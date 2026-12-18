-- ==============================================================================
-- DataLens AI - Phase 3: Production Auth, Dashboards, PDF Reports & Monitoring
-- ==============================================================================

-- Users table for RBAC and dataset ownership
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL DEFAULT 'analyst' CHECK (role IN ('admin', 'analyst', 'viewer')),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- Refresh tokens table supporting rotation & reuse detection
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(128) NOT NULL UNIQUE,
    family_id UUID NOT NULL,
    revoked_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family_id ON refresh_tokens (family_id);

-- Extend reports table for ownership & PDF artifacts
ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
    ADD COLUMN IF NOT EXISTS pdf_filename VARCHAR(512);

CREATE INDEX IF NOT EXISTS idx_reports_owner_id ON reports (owner_id);

-- Custom dashboards persistence
CREATE TABLE IF NOT EXISTS custom_dashboards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
    name VARCHAR(255) NOT NULL,
    description TEXT,
    layout JSONB NOT NULL DEFAULT '[]'::jsonb,
    kpi_config JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_custom_dashboards_owner ON custom_dashboards (owner_id, updated_at DESC);

-- Telemetry & monitoring events
CREATE TABLE IF NOT EXISTS telemetry_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id VARCHAR(128),
    event_type VARCHAR(64) NOT NULL,
    endpoint VARCHAR(255),
    status_code INTEGER,
    latency_ms DOUBLE PRECISION,
    agent_execution_ms DOUBLE PRECISION,
    query_execution_ms DOUBLE PRECISION,
    llm_tokens_used INTEGER NOT NULL DEFAULT 0,
    model_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_code VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_telemetry_created_at ON telemetry_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_event_type ON telemetry_events (event_type);

DROP TRIGGER IF EXISTS set_users_timestamp ON users;
CREATE TRIGGER set_users_timestamp
    BEFORE UPDATE ON users
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_timestamp();

DROP TRIGGER IF EXISTS set_custom_dashboards_timestamp ON custom_dashboards;
CREATE TRIGGER set_custom_dashboards_timestamp
    BEFORE UPDATE ON custom_dashboards
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_timestamp();

