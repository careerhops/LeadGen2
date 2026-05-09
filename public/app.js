const form = document.querySelector("#lead-form");
const summary = document.querySelector("#summary");
const status = document.querySelector("#status");
const results = document.querySelector("#results");
const template = document.querySelector("#lead-template");

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function setStatus(message, kind = "info") {
  status.textContent = message;
  status.dataset.kind = kind;
}

function renderEmpty(message) {
  results.innerHTML = `<div class="empty-state">${escapeHtml(message)}</div>`;
}

function mapUrl(lead) {
  if (lead.lat && lead.lon) {
    return `https://www.openstreetmap.org/?mlat=${lead.lat}&mlon=${lead.lon}#map=18/${lead.lat}/${lead.lon}`;
  }
  return `https://www.openstreetmap.org/${lead.osmType}/${lead.osmId}`;
}

function renderLeads(payload) {
  results.innerHTML = "";
  if (!payload.leads.length) {
    renderEmpty("No matching leads found. Try a broader profession or location.");
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const lead of payload.leads) {
    const node = template.content.cloneNode(true);
    node.querySelector(".lead-name").textContent = lead.name;
    node.querySelector(".lead-category").textContent = lead.category.replaceAll("_", " ");
    node.querySelector(".lead-phone").innerHTML = `<a href="tel:${escapeHtml(lead.phone)}">${escapeHtml(lead.phone)}</a>`;
    node.querySelector(".lead-address").textContent = lead.address || "Address not provided";

    const mapLink = node.querySelector(".lead-map");
    mapLink.href = mapUrl(lead);
    mapLink.textContent = "Open in map";

    fragment.append(node);
  }

  results.append(fragment);
}

function buildStorageMessage(storage) {
  if (!storage?.enabled) {
    return "Search completed. S3 storage is currently disabled.";
  }

  if (storage.saved) {
    return `Stored ${storage.key} in S3 bucket ${storage.bucket}.`;
  }

  return "Search completed, but the S3 upload was not confirmed.";
}

async function searchLeads(profession, location) {
  const params = new URLSearchParams({ profession, location });
  const response = await fetch(`/api/search?${params.toString()}`);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Search failed.");
  }

  return payload;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const profession = document.querySelector("#profession").value.trim();
  const location = document.querySelector("#location").value.trim();
  if (!profession || !location) {
    setStatus("Enter both a profession and location.", "error");
    return;
  }

  setStatus("Searching OpenStreetMap sources for matching leads...", "loading");
  summary.textContent = "Working...";
  renderEmpty("Loading results...");

  try {
    const payload = await searchLeads(profession, location);
    summary.textContent = `${payload.totalLeads} lead(s) in ${payload.normalizedLocation}`;
    setStatus(
      `Scanned ${payload.totalCandidates} candidates and kept only phone-number leads without a website. ${buildStorageMessage(payload.storage)}`,
      "success"
    );
    renderLeads(payload);
  } catch (error) {
    summary.textContent = "Search failed";
    setStatus(error instanceof Error ? error.message : "Unexpected error.", "error");
    renderEmpty("The search did not complete. Try again in a moment.");
  }
});
