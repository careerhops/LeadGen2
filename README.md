# OSM Professional Leads Finder

This application helps find local professional leads from OpenStreetMap that:

- have a phone number
- do not have a website
- roughly match the profession or service name the user searched for
- are stored as JSON search snapshots in Amazon S3

The stack is intentionally simple:

- Frontend: vanilla HTML, CSS, and browser JavaScript
- Backend: Node.js native `http` server with built-in `fetch`
- AWS SDK: S3 persistence for successful searches
- Data sources: Nominatim for geocoding and Overpass API for OpenStreetMap search
- Containerization: Docker
- AWS infrastructure: Terraform + ECS Fargate + Application Load Balancer + S3

## How the search works

1. The user enters a profession and a location or postal code.
2. The backend geocodes the location using Nominatim.
3. The backend queries Overpass for map objects inside the location bounds that have a phone number.
4. The backend removes any result that already has a website.
5. The backend ranks the remaining results by profession similarity using business tags such as `name`, `craft`, `shop`, `office`, `amenity`, `healthcare`, and `description`.
6. When `LEADS_S3_BUCKET` is configured, the backend stores each successful search response in S3 as a timestamped JSON object.

## Project structure

```text
.
├── Dockerfile
├── README.md
├── package.json
├── public
│   ├── app.js
│   ├── index.html
│   └── styles.css
├── server.js
└── terraform
    ├── main.tf
    ├── outputs.tf
    ├── providers.tf
    ├── terraform.tfvars.example
    └── variables.tf
```

## Run locally in Visual Studio Code

### 1. Open the project

Open this folder in Visual Studio Code:

- `/Users/madhubhatt/Documents/LeadGen2`

### 2. Check your Node version

Use Node 18 or newer. In the VS Code terminal:

```bash
node -v
```

### 3. Install dependencies

```bash
npm install
```

### 4. Configure S3 for local testing

Use an existing S3 bucket or create one:

```bash
export AWS_REGION=us-east-1
export TEST_BUCKET_NAME=leadgen2-local-$(date +%s)
aws s3 mb s3://$TEST_BUCKET_NAME --region $AWS_REGION
export LEADS_S3_BUCKET=$TEST_BUCKET_NAME
```

The app uses your existing AWS CLI credentials locally.

### 5. Start the app

```bash
npm run dev
```

If port binding on `0.0.0.0` is restricted in your environment, use:

```bash
HOST=127.0.0.1 npm run dev
```

The app will run at:

- [http://localhost:3000](http://localhost:3000)

### 6. Verify local S3 storage

- Search for a profession and location in the browser
- Confirm the response mentions the S3 object key
- Check S3:

```bash
aws s3 ls s3://$LEADS_S3_BUCKET/searches/ --recursive
```

## Run with Docker locally

### Build the image

```bash
docker build -t osm-leads-finder:latest .
```

### Start the container with S3 settings

```bash
docker run --rm -p 3000:3000 \
  -e AWS_REGION=$AWS_REGION \
  -e LEADS_S3_BUCKET=$LEADS_S3_BUCKET \
  osm-leads-finder:latest
```

Then open:

- [http://localhost:3000](http://localhost:3000)

## Deploy to AWS with Docker and Terraform

These steps assume:

- AWS CLI is already configured
- Docker Desktop is installed on your Apple Silicon Mac
- Terraform is installed

### 1. Pick a region and account

```bash
export AWS_REGION=us-east-1
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
```

### 2. Create an ECR repository

```bash
aws ecr create-repository --repository-name osm-leads-finder --region $AWS_REGION
```

### 3. Build an image that works for ECS Fargate

Because you are on an Apple Silicon Mac, build for Linux AMD64:

```bash
docker buildx build --platform linux/amd64 -t osm-leads-finder:latest .
```

### 4. Tag and push the image to ECR

```bash
docker tag osm-leads-finder:latest $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/osm-leads-finder:latest
aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
docker push $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/osm-leads-finder:latest
```

### 5. Prepare Terraform variables

```bash
cd terraform
cp terraform.tfvars.example terraform.tfvars
```

Edit `terraform.tfvars` and set:

```hcl
aws_region      = "us-east-1"
project_name    = "osm-leads-finder"
container_image = "123456789012.dkr.ecr.us-east-1.amazonaws.com/osm-leads-finder:latest"
```

### 6. Run Terraform

```bash
terraform init
terraform plan
terraform apply
```

### 7. Get the deployment outputs

```bash
terraform output alb_dns_name
terraform output leads_bucket_name
```

Open the app:

```text
http://<alb_dns_name>
```

## AWS resources created by Terraform

- VPC
- 2 public subnets
- Internet gateway
- Route table
- Security groups
- Application Load Balancer
- Target group and listener
- CloudWatch log group
- ECS task execution IAM role
- ECS task role with S3 write permissions
- ECS cluster
- ECS Fargate task definition
- ECS service
- S3 bucket for persisted lead search results

## Update the application after code changes

1. Rebuild the Docker image.
2. Push the updated image to ECR.
3. If the image tag changed, update `terraform.tfvars`.
4. Run `terraform apply`.

## Destroy the AWS resources

```bash
cd terraform
terraform destroy
```

## Notes and limitations

- OpenStreetMap data quality depends on the area. Some professionals may be missing or have incomplete tags.
- Overpass and Nominatim are public services with rate limits. For production scale, consider caching or a managed geocoding/search provider.
- The app stores one JSON object per successful search, not one object per lead.
