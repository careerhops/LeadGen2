# OSM Professional Leads Finder

This project finds professional leads from OpenStreetMap that:

- have a phone number
- do not have a website
- roughly match the profession or service name entered by the user
- are stored as JSON search snapshots in Amazon S3

The app includes:

- a Node.js backend
- a simple browser UI
- Docker support
- Terraform for AWS deployment
- S3 storage for search results

## What this app does

1. The user enters a profession and a location or pin code.
2. The backend geocodes the location using Nominatim.
3. The backend searches OpenStreetMap data using Overpass.
4. The backend keeps only leads that have a phone number and do not have a website.
5. The backend stores each successful search result as a JSON file in S3.

## Project path

Use this folder:

```bash
/Users/madhubhatt/Documents/LeadGen2
```

## Project structure

```text
.
├── Dockerfile
├── README.md
├── package-lock.json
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

## Prerequisites

Install and configure these first:

- Node.js 18 or newer
- Docker Desktop
- AWS CLI
- Terraform
- AWS credentials already configured with permissions for S3, ECR, ECS, IAM, ALB, CloudWatch, and VPC

Check versions:

```bash
node -v
npm -v
docker --version
aws --version
terraform version
```

## Important AWS region note

This deployment is using `us-east-1`.

If your AWS CLI default region is something else, set it before running AWS or Terraform commands for this project:

```bash
export AWS_REGION=us-east-1
```

Without this, AWS CLI checks may fail even though the infrastructure exists.

## Part 1: Run and test locally with S3

### Step 1: Open the project

```bash
cd /Users/madhubhatt/Documents/LeadGen2
```

### Step 2: Install dependencies

```bash
npm install
```

### Step 3: Set the AWS region

```bash
export AWS_REGION=us-east-1
```

### Step 4: Create a temporary S3 bucket for local testing

```bash
export TEST_BUCKET_NAME=leadgen2-local-$(date +%s)
aws s3 mb s3://$TEST_BUCKET_NAME --region $AWS_REGION
export LEADS_S3_BUCKET=$TEST_BUCKET_NAME
```

This bucket is used only for local testing.

### Step 5: Start the app locally

```bash
npm run dev
```

If needed, use this instead:

```bash
HOST=127.0.0.1 npm run dev
```

### Step 6: Open the app in the browser

Open:

[http://localhost:3000](http://localhost:3000)

### Step 7: Test a search locally

In the browser:

- enter a profession such as `plumber`, `dentist`, or `lawyer`
- enter a location such as `Mumbai`, `Pune`, `Austin TX`, or a pin code
- click the search button

### Step 8: Verify local search results were stored in S3

Open another terminal and run:

```bash
aws s3 ls s3://$LEADS_S3_BUCKET/searches/ --recursive
```

You should see JSON files stored under the `searches/` prefix.

### Step 9: Optional local verification by downloading the saved files

```bash
mkdir -p /tmp/leadgen2-searches
aws s3 cp s3://$LEADS_S3_BUCKET/searches/ /tmp/leadgen2-searches --recursive
ls -R /tmp/leadgen2-searches
```

## Part 2: Test locally with Docker

### Step 1: Build the Docker image for local testing

On your Mac, this is fine for local testing:

```bash
cd /Users/madhubhatt/Documents/LeadGen2
docker build -t osm-leads-finder:latest .
```

### Step 2: Run the Docker container with S3 settings

```bash
docker run --rm -p 3000:3000 \
  -e AWS_REGION=$AWS_REGION \
  -e LEADS_S3_BUCKET=$LEADS_S3_BUCKET \
  osm-leads-finder:latest
```

### Step 3: Open the Docker-based app

Open:

[http://localhost:3000](http://localhost:3000)

### Step 4: Test a search again

Run another search in the browser.

### Step 5: Verify Docker-based search results are stored in S3

```bash
aws s3 ls s3://$LEADS_S3_BUCKET/searches/ --recursive
```

## Part 3: Deploy to AWS with Docker and Terraform

## Deployment order

Follow this exact order:

1. test locally with Node.js
2. test locally with Docker
3. build and push Docker image to ECR
4. run Terraform to create AWS infrastructure
5. open the deployed URL
6. verify that the deployed app also stores JSON files in S3

## Step 1: Set AWS variables

```bash
export AWS_REGION=us-east-1
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
```

Optional identity check:

```bash
aws sts get-caller-identity
```

## Step 2: Create the ECR repository

```bash
aws ecr create-repository --repository-name osm-leads-finder --region $AWS_REGION
```

If the repository already exists, AWS will return an error saying so. That is fine.

## Step 3: Build the production image for AWS from your M1 or M2 Mac

Because you are on Apple Silicon, build for Linux AMD64 and load it into local Docker:

```bash
cd /Users/madhubhatt/Documents/LeadGen2
docker buildx build --platform linux/amd64 -t osm-leads-finder:latest --load .
```

This is the recommended AWS build command.

## Step 4: Tag the image for ECR

```bash
docker tag osm-leads-finder:latest $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/osm-leads-finder:latest
```

## Step 5: Log in to ECR

```bash
aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
```

## Step 6: Push the image to ECR

```bash
docker push $AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/osm-leads-finder:latest
```

## Step 7: Prepare Terraform variables

```bash
cd /Users/madhubhatt/Documents/LeadGen2/terraform
cp terraform.tfvars.example terraform.tfvars
```

Edit `terraform.tfvars` and set the correct values:

```hcl
aws_region      = "us-east-1"
project_name    = "osm-leads-finder"
container_image = "123456789012.dkr.ecr.us-east-1.amazonaws.com/osm-leads-finder:latest"
```

Replace `123456789012` with your real AWS account ID.

## Step 8: Initialize Terraform

```bash
terraform init
```

If Terraform `1.5.7` is installed, this project supports it.

## Step 9: Review the Terraform plan

```bash
terraform plan
```

## Step 10: Apply Terraform

```bash
terraform apply
```

Type `yes` when prompted.

## Part 4: Test the deployed AWS app and verify S3 storage

### Step 1: Get the application URL

```bash
cd /Users/madhubhatt/Documents/LeadGen2/terraform
terraform output alb_dns_name
```

Open the returned URL in the browser:

```text
http://<alb_dns_name>
```

### Step 2: Get the Terraform-created S3 bucket name

```bash
terraform output leads_bucket_name
```

### Step 3: Test a search using the AWS URL

In the deployed app:

- enter a profession
- enter a location or pin code
- run a search

### Step 4: Verify that the deployed app stored the file in S3

```bash
aws --region us-east-1 s3 ls s3://$(terraform output -raw leads_bucket_name)/searches/ --recursive
```

You should see JSON files created by the deployed app.

### Step 5: Optional AWS verification by downloading the files

```bash
mkdir -p /tmp/leadgen2-aws-searches
aws --region us-east-1 s3 cp s3://$(terraform output -raw leads_bucket_name)/searches/ /tmp/leadgen2-aws-searches --recursive
ls -R /tmp/leadgen2-aws-searches
```

## AWS resources created by Terraform

Terraform creates these resources:

- VPC
- 2 public subnets
- internet gateway
- route table and subnet associations
- ALB security group
- ECS service security group
- CloudWatch log group
- Application Load Balancer
- target group
- HTTP listener
- ECS execution IAM role
- ECS task IAM role with S3 write permission
- ECS cluster
- ECS task definition
- ECS Fargate service
- S3 bucket for persisted search results

## How updates work later

When you change the app later:

1. rebuild the Docker image
2. push the image to ECR
3. if the image tag changed, update `terraform.tfvars`
4. run `terraform apply` again

## Cleanup

### Remove the temporary local test bucket

```bash
aws s3 rm s3://$LEADS_S3_BUCKET --recursive
aws s3 rb s3://$LEADS_S3_BUCKET
```

### Destroy the AWS infrastructure

```bash
cd /Users/madhubhatt/Documents/LeadGen2/terraform
terraform destroy
```

## Troubleshooting

### If `npm run dev` does not start

Run:

```bash
HOST=127.0.0.1 npm run dev
```

### If no files appear in S3 locally

Check that these are set:

```bash
echo $AWS_REGION
echo $LEADS_S3_BUCKET
aws sts get-caller-identity
```

### If Docker runs but S3 writes do not happen

Make sure the container was started with:

- `AWS_REGION`
- `LEADS_S3_BUCKET`

### If the AWS URL times out or returns 503

Check these in order:

1. Confirm you are querying the correct region:
   ```bash
   export AWS_REGION=us-east-1
   ```

2. Check ECS service health:
   ```bash
   aws --region us-east-1 ecs describe-services \
     --cluster osm-leads-finder-cluster \
     --services osm-leads-finder-service
   ```

3. Check target group health:
   ```bash
   aws --region us-east-1 elbv2 describe-target-health \
     --target-group-arn arn:aws:elasticloadbalancing:us-east-1:544885083015:targetgroup/osm-leads-finder-tg/12783bcae8d9ce4a
   ```

4. Check CloudWatch logs:
   ```bash
   aws --region us-east-1 logs describe-log-streams \
     --log-group-name /ecs/osm-leads-finder \
     --order-by LastEventTime \
     --descending --max-items 5
   ```

5. If the container is crashing after code changes, rebuild and push a fresh image, then run `terraform apply` again.

### If ECS task logs show a missing package error

Rebuild the image and push it again. The Dockerfile installs dependencies during the image build, so the pushed image must be rebuilt after dependency changes.

## Notes

- OpenStreetMap data quality depends on the area.
- Overpass and Nominatim are public services and can rate limit you.
- Each successful search is stored as one JSON object in S3.
- The app stores search snapshots, not one S3 object per individual lead.
