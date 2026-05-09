import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, "public");
const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "0.0.0.0";
const awsRegion = process.env.AWS_REGION ?? "us-east-1";
const leadsBucket = process.env.LEADS_S3_BUCKET ?? "";

const s3Client = leadsBucket
  ? new S3Client({
      region: awsRegion
    })
  : null;

const SEARCHABLE_TAGS = [
  "name",
  "amenity",
  "shop",
  "craft",
  "office",
  "healthcare",
  "tourism",
  "description",
  "service",
  "services",
  "profession",
  "speciality",
  "specialty",
  "operator",
  "brand",
  "man_made"
];

const WEBSITE_TAGS = ["website", "contact:website", "url"];
const PHONE_TAGS = ["phone", "contact:phone", "mobile", "contact:mobile"];
const ADDRESS_TAGS = [
  "addr:housenumber",
  "addr:street",
  "addr:suburb",
  "addr:city",
  "addr:postcode",
  "addr:state"
];

const PROFESSION_SYNONYMS = {
  accountant: ["accountant", "accounting", "tax", "bookkeeping", "ca", "chartered accountant"],
  architect: ["architect", "architecture", "interior", "design", "draughting"],
  carpenter: ["carpenter", "woodwork", "furniture", "joinery"],
  consultant: ["consultant", "advisory", "advisor", "consulting"],
  dentist: ["dentist", "dental", "orthodontic", "clinic"],
  doctor: ["doctor", "physician", "medical", "clinic", "healthcare"],
  electrician: ["electrician", "electrical", "wiring", "repair", "power"],
  gym: ["gym", "fitness", "trainer", "personal training", "wellness"],
  lawyer: ["lawyer", "legal", "advocate", "attorney", "solicitor"],
  mechanic: ["mechanic", "garage", "repair", "service", "auto"],
  painter: ["painter", "painting", "decor", "coating"],
  photographer: ["photographer", "photography", "photo", "studio"],
  physiotherapist: ["physiotherapist", "physio", "rehab", "therapy"],
  plumber: ["plumber", "plumbing", "drain", "sanitary", "pipe"],
  tutor: ["tutor", "coaching", "tuition", "teacher", "training"],
  veterinarian: ["veterinarian", "vet", "animal", "pet clinic"]
};

const STATIC_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon"
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function uniqueTerms(values) {
  return [...new Set(values.filter(Boolean))];
}

function buildProfessionTerms(professionInput) {
  const normalized = normalizeText(professionInput);
  const words = normalized.split(" ").filter(Boolean);
  const synonymMatches = Object.entries(PROFESSION_SYNONYMS)
    .filter(([key, terms]) => normalized.includes(key) || terms.some((term) => normalized.includes(term)))
    .flatMap(([, terms]) => terms);

  return uniqueTerms([normalized, ...words, ...synonymMatches]);
}

function hasWebsite(tags = {}) {
  return WEBSITE_TAGS.some((key) => normalizeText(tags[key]).length > 0);
}

function getPhone(tags = {}) {
  return PHONE_TAGS.map((key) => tags[key]).find((value) => normalizeText(value).length > 0) ?? "";
}

function buildAddress(tags = {}) {
  const pieces = ADDRESS_TAGS.map((key) => tags[key]).filter(Boolean);
  return pieces.join(", ");
}

function getSearchBlob(tags = {}) {
  return normalizeText(SEARCHABLE_TAGS.map((key) => tags[key]).filter(Boolean).join(" "));
}

function calculateLeadScore(lead, professionTerms) {
  const blob = getSearchBlob(lead.tags);
  const exactPhrase = professionTerms[0] && blob.includes(professionTerms[0]) ? 5 : 0;
  const tokenHits = professionTerms.slice(1).filter((term) => term && blob.includes(term)).length;
  const categoryBoost = ["craft", "shop", "office", "amenity", "healthcare"].some((key) =>
    professionTerms.some((term) => normalizeText(lead.tags?.[key]).includes(term))
  )
    ? 2
    : 0;

  return exactPhrase + tokenHits + categoryBoost;
}

function toLead(element, professionTerms) {
  const tags = element.tags ?? {};
  const phone = getPhone(tags);
  const websiteMissing = !hasWebsite(tags);
  const score = calculateLeadScore({ tags }, professionTerms);
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;

  return {
    id: `${element.type}/${element.id}`,
    name: tags.name || "Unnamed business",
    category: tags.craft || tags.shop || tags.office || tags.amenity || tags.healthcare || "professional_service",
    phone,
    address: buildAddress(tags),
    websiteMissing,
    score,
    lat,
    lon,
    osmType: element.type,
    osmId: element.id,
    rawTags: tags
  };
}

async function geocodeLocation(location) {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("q", location);

  const response = await fetch(url, {
    headers: {
      "User-Agent": "osm-professional-leads-finder/1.0"
    }
  });

  if (!response.ok) {
    throw new Error(`Failed to geocode location. Upstream status ${response.status}.`);
  }

  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) {
    throw new Error("No matching location found. Try a broader city name or a valid postal code.");
  }

  return results[0];
}

function buildOverpassQuery(bounds) {
  return `
[out:json][timeout:25];
(
  nwr["phone"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  nwr["contact:phone"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  nwr["mobile"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  nwr["contact:mobile"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
);
out center tags 250;
`.trim();
}

async function fetchOverpassLeads(bounds) {
  const response = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: {
      "Content-Type": "text/plain;charset=UTF-8",
      "User-Agent": "osm-professional-leads-finder/1.0"
    },
    body: buildOverpassQuery(bounds)
  });

  if (!response.ok) {
    throw new Error(`Failed to search OpenStreetMap leads. Upstream status ${response.status}.`);
  }

  const data = await response.json();
  return Array.isArray(data.elements) ? data.elements : [];
}

function parseBounds(geocodeResult) {
  const [south, north, west, east] = geocodeResult.boundingbox.map(Number);
  return { south, north, west, east };
}

function dedupeLeads(leads) {
  const seen = new Set();
  return leads.filter((lead) => {
    const key = normalizeText([lead.name, lead.phone, lead.address].join("|"));
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

async function persistSearchToS3({ profession, location, normalizedLocation, bounds, totalCandidates, leads }) {
  if (!s3Client || !leadsBucket) {
    return {
      enabled: false,
      saved: false,
      message: "S3 persistence is disabled because LEADS_S3_BUCKET is not configured."
    };
  }

  const timestamp = new Date().toISOString();
  const key = [
    "searches",
    `${slugify(profession) || "profession"}__${slugify(location) || "location"}`,
    `${timestamp.replace(/[:.]/g, "-")}.json`
  ].join("/");

  const payload = {
    searchedAt: timestamp,
    query: {
      profession,
      location
    },
    normalizedLocation,
    bounds,
    totalCandidates,
    totalLeads: leads.length,
    leads
  };

  await s3Client.send(
    new PutObjectCommand({
      Bucket: leadsBucket,
      Key: key,
      Body: JSON.stringify(payload, null, 2),
      ContentType: "application/json"
    })
  );

  return {
    enabled: true,
    saved: true,
    bucket: leadsBucket,
    key
  };
}

async function handleLeadSearch(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const profession = url.searchParams.get("profession")?.trim() ?? "";
    const location = url.searchParams.get("location")?.trim() ?? "";

    if (!profession || !location) {
      sendJson(res, 400, {
        error: "Both profession and location are required."
      });
      return;
    }

    const professionTerms = buildProfessionTerms(profession);
    const geocodeResult = await geocodeLocation(location);
    const bounds = parseBounds(geocodeResult);
    const elements = await fetchOverpassLeads(bounds);

    const leads = dedupeLeads(
      elements
        .map((element) => toLead(element, professionTerms))
        .filter((lead) => lead.phone && lead.websiteMissing && lead.score > 0)
        .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name))
        .slice(0, 100)
    );

    const storage = await persistSearchToS3({
      profession,
      location,
      normalizedLocation: geocodeResult.display_name,
      bounds,
      totalCandidates: elements.length,
      leads
    });

    sendJson(res, 200, {
      query: {
        profession,
        location
      },
      normalizedLocation: geocodeResult.display_name,
      bounds,
      totalCandidates: elements.length,
      totalLeads: leads.length,
      storage,
      leads
    });
  } catch (error) {
    sendJson(res, 500, {
      error: error instanceof Error ? error.message : "Unexpected server error."
    });
  }
}

async function serveStaticFile(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const filePath = path.join(publicDir, path.normalize(requestPath));

  if (!filePath.startsWith(publicDir)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  try {
    const data = await readFile(filePath);
    const extension = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": STATIC_TYPES[extension] ?? "application/octet-stream"
    });
    res.end(data);
  } catch {
    sendJson(res, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (req, res) => {
  if (!req.url) {
    sendJson(res, 400, { error: "Bad request" });
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/api/search")) {
    await handleLeadSearch(req, res);
    return;
  }

  if (req.method === "GET" && req.url === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "GET") {
    await serveStaticFile(req, res);
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" });
});

server.listen(port, host, () => {
  console.log(`Server running on http://${host}:${port}`);
});
