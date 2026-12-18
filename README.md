# DataLens AI — Production AI Data Analytics Platform

**DataLens AI** is a modular, production-ready AI data analytics platform built with a separated monorepo architecture combining a React/TypeScript SaaS dashboard, an Express/TypeScript REST API gateway, a Python FastAPI/LangGraph/DuckDB/Scikit-learn microservice, and PostgreSQL/MongoDB persistence.

> **Final Audit & Reference Documentation:** See [`docs/FINAL_QA_AND_ARCHITECTURE_REPORT.md`](docs/FINAL_QA_AND_ARCHITECTURE_REPORT.md) for the complete system architecture diagram, REST API specification, database schemas, observed QA/security/performance benchmarks, known limitations, and demo walkthrough.

---

## Architecture & Technology Stack

| Layer | Technology | Port (Default) | Purpose |
| :--- | :--- | :--- | :--- |
| **Frontend (`apps/web`)** | React 18, TypeScript, Vite, Tailwind CSS, Recharts | `5173` | Responsive SaaS analytics dashboard with dark/light mode |
| **Backend API (`apps/api`)** | Node.js, Express.js, TypeScript, Zod, Helmet, Multer, `pg` | `4000` | REST API, dataset ingestion, PostgreSQL queries, security & rate limiting |
| **AI Service (`apps/ai-service`)** | Python, FastAPI, Pydantic v2, Uvicorn | `8000` | Dedicated AI/ML microservice foundation (Phase 2 ready) |
| **Database (`database/`)** | PostgreSQL 16 | `5432` | Relational metadata, datasets registry, reports, and audit logs |

---

## Monorepo Folder Structure

```text
datalens-ai/
├── apps/
│   ├── web/                          # React + TypeScript + Vite + Tailwind + Recharts
│   │   ├── src/
│   │   │   ├── components/
│   │   │   │   ├── charts/           # Reusable Recharts ChartCard wrapper
│   │   │   │   ├── layout/           # AppLayout, collapsible Sidebar, Topbar
│   │   │   │   └── ui/               # Button, Badge, Card, StatCard, DataTable, Loading/Error/Empty states
│   │   │   ├── context/              # ThemeContext (Light / Dark / System)
│   │   │   ├── lib/                  # Typed API client & formatting helpers
│   │   │   ├── pages/                # Overview, Upload, Dataset History, AI Analyst, Reports, Settings
│   │   │   └── types/                # Shared frontend API interfaces
│   │   ├── .env.example
│   │   └── package.json
│   │
│   ├── api/                          # Node.js + Express.js REST API
│   │   ├── src/
│   │   │   ├── config/               # Zod-validated environment configuration
│   │   │   ├── db/                   # PostgreSQL connection pool & health probe
│   │   │   ├── middlewares/          # Centralized error handler, request ID, secure Multer uploads
│   │   │   ├── routes/               # /health, /datasets, /analytics, /reports
│   │   │   ├── services/             # Business logic & database queries
│   │   │   ├── utils/                # AppError classes, standardized API response envelope
│   │   │   ├── app.ts
│   │   │   └── index.ts
│   │   ├── tests/                    # Automated HTTP API integration tests
│   │   ├── .env.example
│   │   └── package.json
│   │
│   └── ai-service/                   # Python + FastAPI AI Microservice
│       ├── app/
│       │   ├── api/v1/               # /health and /capabilities endpoints
│       │   ├── core/                 # Pydantic settings & centralized exception handlers
│       │   ├── schemas/              # Standardized Pydantic response envelopes
│       │   └── main.py
│       ├── tests/                    # Pytest test suite
│       ├── .env.example
│       ├── pyproject.toml
│       └── requirements.txt
│
├── database/
│   └── migrations/
│       └── 001_init.sql              # Initial PostgreSQL schema (datasets, reports, audit_logs)
├── .env.example                      # Root environment template
├── docker-compose.yml                # Optional PostgreSQL container setup
├── package.json                      # NPM workspaces & monorepo scripts
└── README.md
```

---

## Prerequisites

- **Node.js** `>= 20.0.0` and **npm** `>= 10.0.0`
- **Python** `>= 3.11` (or [`uv`](https://docs.astral.sh/uv/) for fast virtual environment & dependency management)
- **PostgreSQL** `>= 15` (local installation or Docker via `docker-compose.yml`)

---

## 1. Environment Configuration

Copy the environment template at the repository root (and customize your local database credentials):

```bash
cp .env.example .env
```

> **Security Note:** Never commit `.env` files or real credentials/API keys. To enable Phase 2 natural-language AI chat and insight generation, set `LLM_PROVIDER` (`gemini` or `openai`), `LLM_MODEL`, and `LLM_PROVIDER_API_KEY` in `.env`.

---

## 2. Database Setup (PostgreSQL)

### Option A: Using Docker Compose (Recommended)
```bash
docker compose up -d postgres
```
This automatically initializes the `datalens_ai` database and runs all SQL migrations in `database/migrations/` (`001_init.sql`, `002_dataset_profiling.sql`, and `003_ai_intelligence.sql`).

### Option B: Local PostgreSQL Installation
Create the database and user, then apply the schema migrations:
```bash
psql -U postgres -c "CREATE USER datalens WITH PASSWORD 'change_me_in_local_env';"
psql -U postgres -c "CREATE DATABASE datalens_ai OWNER datalens;"
psql -U datalens -d datalens_ai -f database/migrations/001_init.sql
psql -U datalens -d datalens_ai -f database/migrations/002_dataset_profiling.sql
psql -U datalens -d datalens_ai -f database/migrations/003_ai_intelligence.sql
```

### Option C: MongoDB (Local or Atlas)
Set `MONGODB_URI` in `.env` (for example `MONGODB_URI=mongodb://127.0.0.1:27017/datalens_ai`). Collections and indexes are created automatically on first connection—no SQL migrations required.

---

## 3. Installing Dependencies

### Frontend & Express Backend (npm workspaces)
From the repository root:
```bash
npm install
```

### FastAPI AI Service (Python)
Using `uv` (recommended) or standard `venv` + `pip`:

```bash
cd apps/ai-service
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

Or with `uv`:
```bash
cd apps/ai-service
uv venv
uv pip install -r requirements.txt
```

---

## 4. Running All Three Services

Open three terminal tabs (or run each service independently):

### Terminal 1 — Express Backend API (`http://localhost:4000`)
```bash
npm run dev:api
```

### Terminal 2 — FastAPI AI Service (`http://localhost:8000`)
```bash
cd apps/ai-service
# Activate your .venv first, then:
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### Terminal 3 — React Frontend (`http://localhost:5173`)
```bash
npm run dev:web
```

---

## 5. API & Health-Check Endpoints

Both backend services use a standardized JSON envelope:

```json
{
  "success": true,
  "data": { ... },
  "requestId": "uuid",
  "timestamp": "2026-12-17T12:00:00.000Z"
}
```

### Express Backend (`http://localhost:4000`)
- `GET /health` & `GET /api/v1/health` — Reports API uptime, PostgreSQL connection health, and FastAPI AI service reachability.
- `POST /api/datasets/upload` — Upload a CSV/Excel file, validate binary signature, profile via FastAPI Pandas, and persist metadata in PostgreSQL.
- `GET /api/datasets` — List datasets with pagination and search (`?search=&status=&page=&limit=`).
- `GET /api/datasets/:id` — Retrieve dataset metadata, statistics, and column profiles by UUID.
- `GET /api/datasets/:id/preview` — Paginated, searchable row preview (`?page=&limit=&search=`).
- `DELETE /api/datasets/:id` — Delete dataset metadata and remove the uploaded file on disk.
- `GET /api/v1/analytics/overview` — Aggregated workspace dataset & storage metrics.
- `GET /api/v1/reports` — List saved analytical reports.
- `POST /api/ai/chat` — Natural-language Q&A with optional SSE streaming (`stream: true`), persisting conversations and messages in PostgreSQL.
- `POST /api/ai/analyze` — Controlled Pandas & NumPy statistical analysis (aggregations, trends, correlations, distributions, outliers, missingness).
- `POST /api/ai/generate-sql` — LLM Text-to-SQL generation with `sqlglot` AST `SELECT`-only validation.
- `POST /api/ai/insights` — Grounded AI findings, trends, anomalies, business observations, and recommendations.
- `GET /api/ai/history` — List workspace conversation history.
- `GET /api/ai/conversations/:id` — Retrieve full conversation thread and messages.

- `POST /api/auth/register`, `/api/auth/login`, `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/users` — JWT authentication, refresh token rotation with reuse detection, and RBAC (`admin`, `analyst`, `viewer`).
- `POST /api/ml/anomalies` — Scikit-learn Isolation Forest, Local Outlier Factor, and Z-score anomaly detection.
- `POST /api/ml/predict` — Linear Regression, Random Forest Regression, and ARIMA forecasting with sequential train/test split and confidence intervals.
- `POST /api/multi-agent/run` — 6-agent LangGraph Multi-Agent system (Supervisor, Data Analyst, SQL, ML, Visualization, Report) with human approval gate.
- `POST /api/reports/generate`, `GET /api/reports/:id/download`, `DELETE /api/reports/:id` — Executive PDF report generation and download.
- `GET/POST/PUT/DELETE /api/dashboards` — Custom dashboard builder persistence.
- `GET /api/monitoring/metrics`, `GET /api/monitoring/evaluation` — API latency, LLM token usage, error logs, and ML benchmarks.

### FastAPI AI Service (`http://localhost:8000`)
- `GET /health` & `GET /api/v1/health` — Python service health and runtime metadata.
- `POST /api/v1/datasets/profile`, `/api/v1/datasets/preview` — Pandas CSV/Excel profiling and paginated preview.
- `POST /api/v1/ai/chat`, `/api/v1/ai/analyze`, `/api/v1/ai/generate-sql`, `/api/v1/ai/insights` — 9-stage LangGraph orchestration, DuckDB read-only SQL execution, Pandas/NumPy engine, and Recharts recommendation.
- `POST /api/v1/ml/anomalies`, `/api/v1/ml/predict`, `/api/v1/multi-agent/run`, `/api/v1/reports/pdf` — ML anomaly detection, predictive forecasting, multi-agent orchestration, and ReportLab/Matplotlib PDF generation.
- `GET /api/v1/capabilities` — AI provider configuration and active modules.
- `GET /docs` — Interactive OpenAPI/Swagger documentation (in non-production mode).

---

## 6. Production Deployment (Docker & AWS)

- Run full containerized stack locally or on EC2:
  ```bash
  docker compose -f docker-compose.prod.yml up -d --build
  ```
- See `deploy/aws/ec2-rds-deploy.md`, `deploy/aws/nginx-https.conf`, `deploy/aws/s3-iam-policy.json`, and `deploy/aws/backup-postgres.sh` for AWS EC2, S3, RDS PostgreSQL, HTTPS/TLS, and automated encrypted database backups.

---

## 7. Building & Testing

```bash
# Typecheck both Express API and React frontend
npm run typecheck

# Production build for both Express API and React frontend
npm run build

# Run Express API integration tests
npm run test:api

# Run FastAPI AI service tests (inside apps/ai-service with venv active)
pytest
```

