# DataLens AI — AWS Production Deployment Guide (EC2, S3, RDS, HTTPS)

## 1. Architecture Overview

- **Compute (EC2 / ECS)**: Runs the containerized `web` (Nginx), `api` (Node.js/Express), and `ai-service` (Python/FastAPI) via `docker-compose.prod.yml` or ECS Fargate tasks.
- **Database (Amazon RDS for PostgreSQL 16)**: Multi-AZ RDS instance with storage encryption enabled, automated 7-day daily snapshots, and private VPC security group restricting port `5432` to the API security group only.
- **Object Storage (Amazon S3)**: Dedicated bucket (`datalens-ai-artifacts-prod`) with SSE-AES256/KMS encryption, public access blocked, and least-privilege IAM policy (`deploy/aws/s3-iam-policy.json`).
- **HTTPS / TLS**: Terminate TLS 1.2/1.3 at an AWS Application Load Balancer (ACM certificate) or Nginx reverse proxy (`deploy/aws/nginx-https.conf` with Let's Encrypt).

---

## 2. EC2 & Docker Compose Deployment

1. Launch an Ubuntu 24.04 LTS EC2 instance (`t3.medium` or larger) in a VPC with IAM Instance Profile attached using `deploy/aws/s3-iam-policy.json`.
2. Install Docker Engine & Docker Compose plugin.
3. Configure production `.env` (never commit secrets):
   ```env
   NODE_ENV=production
   AUTH_REQUIRED=true
   CORS_ORIGIN=https://datalens.example.com
   POSTGRES_DB=datalens_ai
   POSTGRES_USER=datalens
   POSTGRES_PASSWORD=<strong-rds-password>
   DATABASE_URL=postgresql://datalens:<strong-rds-password>@<rds-endpoint>:5432/datalens_ai
   JWT_ACCESS_SECRET=<64-char-random-hex>
   JWT_REFRESH_SECRET=<64-char-random-hex>
   LLM_PROVIDER=gemini
   LLM_MODEL=gemini-2.5-flash
   LLM_PROVIDER_API_KEY=<your-provider-key>
   ```
4. Apply SQL migrations (`database/migrations/001_init.sql` through `004_phase3_production.sql`) to RDS PostgreSQL.
5. Build and start containers:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
6. Configure Nginx HTTPS (`deploy/aws/nginx-https.conf`) with Certbot (`certbot --nginx -d datalens.example.com`) or attach an ALB with ACM TLS certificate.

---

## 3. Health Checks, Logging & Backups

- **Health Probes**:
  - Frontend: `GET /` (`200 OK`)
  - Express API: `GET /health` & `GET /api/v1/health`
  - FastAPI AI Service: `GET /health`
- **Logging & Monitoring**:
  - Configure Docker `awslogs` log driver to stream structured JSON logs (`X-Request-Id`, latency, status) to Amazon CloudWatch Logs.
  - Monitor application telemetry directly in DataLens UI at `/monitoring` (`GET /api/monitoring/metrics`).
- **Automated Database Backups**:
  - Enable RDS automated backups + schedule `deploy/aws/backup-postgres.sh` via cron for encrypted S3 `pg_dump` archives.

