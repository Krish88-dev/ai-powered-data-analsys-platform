#!/usr/bin/env bash
set -euo pipefail

# Automated PostgreSQL Backup Script for RDS / Docker Postgres -> Encrypted S3
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_FILE="/tmp/datalens_ai_${TIMESTAMP}.sql.gz"
S3_BUCKET="${BACKUP_S3_BUCKET:?Set BACKUP_S3_BUCKET}"

pg_dump "${DATABASE_URL:?Set DATABASE_URL}" --no-owner --no-acl | gzip > "${BACKUP_FILE}"
aws s3 cp "${BACKUP_FILE}" "s3://${S3_BUCKET}/postgres-backups/datalens_ai_${TIMESTAMP}.sql.gz" --sse AES256
rm -f "${BACKUP_FILE}"

echo "[Backup] Completed s3://${S3_BUCKET}/postgres-backups/datalens_ai_${TIMESTAMP}.sql.gz"

