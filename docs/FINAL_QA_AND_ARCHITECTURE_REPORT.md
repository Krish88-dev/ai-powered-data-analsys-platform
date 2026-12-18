# DataLens AI — Final Integration, QA, Security, Performance & Architecture Report

## 1. System Architecture

DataLens AI uses a separated three-tier monorepo architecture with dual persistence support (PostgreSQL 16 via `pg` + SQL migrations, or MongoDB via the official Node driver when `MONGODB_URI` is configured):

```mermaid
flowchart LR
  User["Browser / Client"] -->|HTTP / HTTPS| Web["React + TypeScript + Vite<br/>Nginx Proxy (Port 80 / 5173)"]
  Web -->|/api/v1/*| API["Node.js + Express.js API<br/>(Port 4000)"]
  API -->|SQL / Collections| DB[("PostgreSQL 16 / MongoDB")]
  API -->|Disk / S3| Storage[("Uploads & PDF Artifacts")]
  API -->|Internal REST + Multipart| AI["Python FastAPI + LangGraph<br/>(Port 8000)"]
  AI -->|Read-only SQL| DuckDB[("DuckDB In-Memory")]
  AI -->|Analytics & ML| ML["Pandas / NumPy / Scikit-learn / Statsmodels"]
  AI -->|PDF Export| PDF["ReportLab + Matplotlib"]
  AI -->|Optional LLM| LLM["Gemini / OpenAI Provider"]
```

### Service Boundaries
- **Frontend (`apps/web`)**: React 18, TypeScript, Vite, Tailwind CSS, Recharts. Pages include Overview Dashboard, Dataset Upload & History, Dataset Detail + Preview + Re-profile, AI Analyst Chat Workspace, ML Lab (Anomaly Detection & Predictive Forecasting), Multi-Agent Studio, Custom Dashboard Builder, Executive PDF Reports, System Monitoring, and Settings.
- **API Gateway (`apps/api`)**: Express.js, TypeScript, Zod, Helmet, CORS, proxy-aware rate limiting (`authRateLimiter` + API limiter), JWT access + refresh token rotation (scrypt password hashing), RBAC (`admin`, `analyst`, `viewer`), workspace/user ownership scoping, Multer file upload guardrails, and telemetry tracking.
- **AI & ML Microservice (`apps/ai-service`)**: FastAPI, LangGraph (9-stage single-agent chat + 6-agent Multi-Agent workflow with approval gate), `sqlglot` AST `SELECT`-only validator, read-only DuckDB execution engine, bounded DataFrame LRU cache (`16` entries, `<= 25 MB` raw buffer per entry), Pandas/NumPy controlled statistics engine, Scikit-learn (`IsolationForest`, `LocalOutlierFactor`, Z-score; `LinearRegression`, `RandomForestRegressor`), Statsmodels (`ARIMA`), and ReportLab + Matplotlib PDF generator.

---

## 2. Audit Fixes Applied During Final QA

1. **SQL Validator Keyword False Positives & AST Safety (`apps/ai-service/app/services/sql_validator.py`)**: Replaced raw keyword substring blocking (which rejected legitimate column names/literals like `"update"`, `"set"`, `"create"`) with a full `sqlglot` AST node traversal checking forbidden statement/expression classes (`Insert`, `Update`, `Delete`, `Drop`, `Alter`, `Create`, `Command`, etc., resolved defensively via `hasattr`), preserving comment stripping, multi-statement rejection, table allowlist (`dataset`), and DuckDB dangerous-function allowlist blocking.
2. **Excel Structural Cleanup & DataFrame Caching (`apps/ai-service/app/services/dataset_profiler.py`)**:
   - `_clean_tabular_dataframe` removes empty margin columns/rows, promotes displaced header rows in real-world Excel workbooks (resolving HTTP 400 failures on multi-row title banners), and re-infers numeric/datetime types.
   - Bounded LRU DataFrame cache `_DF_CACHE` (`OrderedDict`, max 16 datasets, `<= 25 MB` raw size, returning `.copy()`) speeds up repeated pagination, AI queries, ML runs, and PDF generation.
3. **Express Proxy, Auth Rate Limiting & Cross-Tenant Isolation**:
   - `apps/api/src/app.ts`: Enabled `app.set('trust proxy', 1)` for accurate reverse-proxy IP rate limiting and added dedicated `authRateLimiter` (30 requests / 15 minutes) on `/api/auth` and `/api/v1/auth`.
   - `apps/api/src/services/dataset.service.ts`: Scoped PostgreSQL `reports` count query in `getOverviewMetrics` by `WHERE owner_id = $1`.
   - `apps/api/src/services/conversation.service.ts`: Enforced `existing.dataset_id === datasetId` verification on conversation continuation for both PostgreSQL and MongoDB.
   - `apps/api/src/routes/ai.routes.ts`: Added `ai_workflow` telemetry recording on `/generate-sql` and `/insights`.
4. **Frontend Integrity & Real Telemetry UI**:
   - `apps/web/src/pages/OverviewPage.tsx`: Removed static placeholder `BASELINE_TELEMETRY` and hardcoded `"PostgreSQL"` copy; replaced with live record counts across uploaded datasets and empty states when empty.
   - `apps/web/src/pages/MlLabPage.tsx`: Cleared stale columns/results upon dataset switching and disabled ML/forecasting controls when minimum row or numeric-column preconditions are unmet.
   - `apps/web/src/pages/DatasetDetailPage.tsx` & `apps/web/src/lib/api.ts`: Wired `POST /api/datasets/:id/reprofile` button for updating legacy dataset profiles.
   - `apps/web/src/pages/SettingsPage.tsx`: Aligned security & database status copy with actual authentication, AST SQL, and file-validation controls.
5. **Docker Reverse-Proxy Upload Limit (`apps/web/nginx.conf` & `docker-compose.prod.yml`)**: Added `client_max_body_size 30M;` inside container Nginx configuration so uploads up to 25 MB succeed instead of hitting Nginx's 1 MB default, and passed optional `MONGODB_URI` to the `api` container.

---

## 3. REST API Reference

All Express responses follow the envelope `{ success, data, requestId, timestamp, meta? }` (or `{ success: false, error: { code, message, details? } }`). Routes are mounted at both `/api/*` and `/api/v1/*`.

### Express API (`apps/api`)
- **Health**: `GET /health`, `GET /api/v1/health`
- **Auth & RBAC**: `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/users` (`admin`), `PATCH /api/auth/users/:id/role` (`admin`)
- **Datasets**: `POST /api/datasets/upload`, `GET /api/datasets`, `GET /api/datasets/:id`, `GET /api/datasets/:id/preview`, `POST /api/datasets/:id/reprofile`, `DELETE /api/datasets/:id`
- **Overview**: `GET /api/analytics/overview`
- **AI Intelligence**: `POST /api/ai/chat` (JSON or SSE stream), `POST /api/ai/analyze`, `POST /api/ai/generate-sql`, `POST /api/ai/insights`, `GET /api/ai/history`, `GET /api/ai/conversations/:id`
- **ML & Multi-Agent**: `POST /api/ml/anomalies`, `POST /api/ml/predict`, `POST /api/multi-agent/run`
- **Reports & Dashboards**: `GET /api/reports`, `POST /api/reports/generate`, `GET /api/reports/:id`, `GET /api/reports/:id/download`, `DELETE /api/reports/:id`; `GET/POST /api/dashboards`, `PUT/DELETE /api/dashboards/:id`
- **Monitoring**: `GET /api/monitoring/metrics`, `GET /api/monitoring/evaluation`

### FastAPI Microservice (`apps/ai-service`)
- `GET /health`, `GET /api/v1/health`, `GET /api/v1/capabilities`
- `POST /api/v1/datasets/profile`, `POST /api/v1/datasets/preview`
- `POST /api/v1/ai/chat`, `POST /api/v1/ai/analyze`, `POST /api/v1/ai/generate-sql`, `POST /api/v1/ai/insights`
- `POST /api/v1/ml/anomalies`, `POST /api/v1/ml/predict`, `POST /api/v1/multi-agent/run`, `POST /api/v1/reports/pdf`

---

## 4. Database Schema

### PostgreSQL (`database/migrations/`)
- `001_init.sql` & `002_dataset_profiling.sql`: `datasets` (owner isolation, file hash/size, column stats & JSONB `columns_schema` / `profile_summary`), `reports`, `audit_logs`, timestamp update trigger.
- `003_ai_intelligence.sql`: `ai_conversations`, `ai_messages` (`generated_sql`, `analysis_result`, `chart_config`, `insights`, `workflow_trace`).
- `004_phase3_production.sql`: `users` (role constraint `admin | analyst | viewer`), `refresh_tokens` (rotation families & revocation), `custom_dashboards`, `telemetry_events`, `reports.owner_id` / `reports.pdf_filename`.

### MongoDB (`apps/api/src/db/mongo.ts`)
Used automatically when `MONGODB_URI` is set in `.env`. Indexed collections: `users`, `refresh_tokens`, `datasets`, `reports`, `custom_dashboards`, `ai_conversations`, `ai_messages`, and `telemetry_events`.

---

## 5. Verification & Observed Benchmark Results

All tests below were executed directly after final code edits unless noted otherwise.

### A. Automated Python Test & Benchmark Suite (`apps/ai-service/.venv/Scripts/python.exe -m pytest -v -s`)
- **Result**: **28 passed, 0 failed** in `11.83s` (`test_ai_engine.py`, `test_datasets.py`, `test_health.py`, `test_phase3_ml_and_eval.py`, `test_qa_benchmarks.py`).
- **Known-Answer SQL & Math Accuracy** (`test_qa_known_answer_math_and_sql_accuracy`): Exact match on controlled Pandas summary (`revenue.sum = 6000.0`, `mean = 1000.0`, `total_missing_cells = 1`) and DuckDB SQL aggregation (`Hardware=3000.0`, `Software=2000.0`, `Services=1000.0`, `query_ms=7.84`).
- **50,000-Row Performance & Cache** (`test_qa_large_dataset_performance_cache_and_memory`):
  - Cold CSV load/parse: `1758.18 ms`
  - Warm LRU cache hit: `1.41 ms`
  - DuckDB grouped aggregation on 50k rows: `12.88 ms`
  - Peak traced Python memory during load: `13.99 MB`
  - Safety row-cap (`LIMIT 500`): enforced (`row_count == 500`)
- **Anomaly Detection Ground-Truth Benchmark (100 rows, 3 planted outliers)**:
  - `isolation_forest`: `flagged=3`, `recall=1.00`, `precision=1.00`
  - `lof`: `flagged=3`, `recall=1.00`, `precision=1.00`
  - `zscore`: `flagged=3`, `recall=1.00`, `precision=1.00`
- **Predictive Analytics Ground-Truth Evaluation (50-point sequential split, no future leakage)**:
  - `linear_regression`: `MAE=0.7485`, `RMSE=0.8387`, `R2=0.9897`
  - `arima`: `MAE=1.3008`, `RMSE=1.6926`, `R2=0.9579`
  - `random_forest`: `MAE=18.2886`, `RMSE=20.0631`, `R2=-4.9149` (reflects decision-tree inability to extrapolate beyond training range on a monotonically rising trend — see Known Limitations).
- **Security Checks**: PE (`MZ`) binaries masquerading as `.csv`/`.xlsx` rejected with HTTP `400 INVALID_FILE_CONTENT`; SQL AST checks permit safe quoted keyword columns (`"update"`, `"set"`) while blocking `WITH ... DELETE`, `CREATE TABLE`, `COPY`, `ATTACH`, `PRAGMA`, `pg_catalog`, inline comments, and stacked statements.

### B. Automated Typecheck, Production Build & Express API Suite (`npm run typecheck`, `npm run build`, `npm run test:api`)
- **Typecheck & Vite/TSC Build**: Passed cleanly (`0` errors; Vite bundle built in `4.04s`).
- **Express Integration Suite (`pg-mem` + spawned Uvicorn FastAPI)**: **13 passed, 0 failed across 4 suites** (`tests 13, suites 4, pass 13, fail 0, skipped 0`, `10646.69 ms`). Covers JWT registration/refresh rotation/reuse revocation, RBAC `403`, CSV/Excel profiling & deletion, spoofed executable rejection, Pandas `/api/ai/analyze`, `503` propagation without LLM key, ML anomaly/forecast/multi-agent, PDF generation & binary `%PDF-` download, custom dashboards, and monitoring metrics.

### C. Live End-to-End Integration & Concurrency Test (MongoDB + Running Services)
Executed against running `http://localhost:5173`, `http://localhost:4000/api/v1`, and `http://127.0.0.1:8000` backed by local MongoDB (`mongodb://127.0.0.1:27017/datalens_ai`):
- **Health**: Web `200 (40.37 ms)`, AI `200 (2.73 ms)`, API `200 (5.33 ms)`, DB `connected (MongoDB connected)`.
- **Existing Real Excel Dataset (`Project-Management-Sample-Data.xlsx`, 46 rows × 7 cols, 2 numeric cols)**: Re-profile `14.5 ms`, Isolation Forest anomalies `3 flagged (106.47 ms)`, Random Forest 5-step forecast `(92.88 ms)`.
- **Authenticated Full Workflow & 5-Request Concurrency Burst**:
  - CSV upload: `11.69 ms`
  - Cross-user unauthenticated isolation check: `403 Forbidden`
  - Controlled analysis `/api/ai/analyze`: `18.82 ms`
  - Multi-Agent orchestration `/api/multi-agent/run`: `225.15 ms`
  - PDF report generation + download: `364.66 ms` (`64,958` bytes valid PDF)
  - Concurrent 5-request burst (`preview p1`, `preview p2`, `get dataset`, `analyze`, `health`): `27.92 ms` total; all temporary test artifacts deleted cleanly afterward.

---

## 6. Installation, Docker & AWS Production Deployment

### Local Development
1. Copy `.env.example` to `.env` and set either `MONGODB_URI` or PostgreSQL `DATABASE_URL` plus strong 64-char `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` (and optional `LLM_PROVIDER_API_KEY`).
2. Start services in three terminals:
   - AI Service: `cd apps/ai-service && .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
   - API Server: `npm run dev:api`
   - Web UI: `npm run dev:web`

### Docker & AWS Deployment
- Container definitions: `apps/api/Dockerfile`, `apps/ai-service/Dockerfile`, `apps/web/Dockerfile`, `apps/web/nginx.conf`, and `docker-compose.prod.yml`.
- Start production stack: `docker compose -f docker-compose.prod.yml up -d --build`.
- AWS EC2 + RDS + S3 + Let's Encrypt HTTPS + cron `pg_dump` backup templates reside in `deploy/aws/ec2-rds-deploy.md`, `deploy/aws/nginx-https.conf`, `deploy/aws/s3-iam-policy.json`, and `deploy/aws/backup-postgres.sh`.

---

## 7. Known Limitations & Environment Notes

1. **Local Docker & PostgreSQL Binaries**: Neither `docker` nor `psql` is installed in the local Windows host environment used for this audit; therefore Docker Compose container builds and AWS EC2/RDS runs were verified by static configuration audit (`Dockerfile` / `nginx.conf` / `docker-compose.prod.yml`) rather than live container execution, while PostgreSQL logic was verified via `pg-mem` and live MongoDB persistence.
2. **External LLM Provider Credentials**: Natural-language Text-to-SQL `/api/ai/chat` and `/api/ai/generate-sql` use configurable Gemini/OpenAI APIs (`LLM_PROVIDER_API_KEY`). With an empty key, controlled deterministic endpoints (`/api/ai/analyze`, `/api/ml/*`, `/api/multi-agent/run` analytical stages, `/api/reports/generate`) function normally, while LLM-dependent endpoints cleanly return HTTP `503 LLM_NOT_CONFIGURED`. LLM accuracy in unit tests used `DeterministicTestLLM`.
3. **Tree-Based Trend Extrapolation**: As observed in benchmarking, `random_forest` regression cannot extrapolate linearly beyond historical min/max ranges on purely monotonic upward trends (`R² = -4.91` on the linear synthetic ramp). Users forecasting trending series should select `linear_regression` (`R² = 0.99`) or `arima` (`R² = 0.96`).
4. **Synchronous File Processing**: Profiling and ML runs execute synchronously with a 25 MB Express upload limit; ultra-large multi-hundred-MB datasets would require migrating storage to pre-signed S3 uploads and async job queues (Celery/BullMQ).

---

## 8. Demo Walkthrough

1. Open `http://localhost:5173` in a browser.
2. Inspect live database metrics on **Overview** or open **Datasets** to view `Project-Management-Sample-Data.xlsx` (or upload a CSV/XLSX on **Upload Dataset**).
3. Click **Dataset Detail** → **Re-profile** / inspect paginated rows, missing value stats, and column distributions.
4. Open **ML Lab** → run **Detect Anomalies** (Isolation Forest / LOF / Z-Score) or **Train & Forecast** on numerical columns (`Days Required`, `Progress`).
5. Open **Multi-Agent Studio** or **Reports** → generate & download an executive PDF report, or build a saved KPI/widget layout in **Custom Dashboards** and inspect live telemetry in **Monitoring**.

