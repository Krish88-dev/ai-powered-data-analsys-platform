-- ==============================================================================
-- DataLens AI - Phase 1 Initial PostgreSQL Schema
-- ==============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enum for dataset processing status
DO $$ BEGIN
    CREATE TYPE dataset_status AS ENUM ('uploaded', 'validated', 'queued', 'archived', 'error');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- Datasets metadata table
CREATE TABLE IF NOT EXISTS datasets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    file_format VARCHAR(32) NOT NULL,
    mime_type VARCHAR(128),
    file_size_bytes BIGINT NOT NULL DEFAULT 0,
    row_count INTEGER,
    column_count INTEGER,
    columns_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
    storage_path VARCHAR(512),
    status dataset_status NOT NULL DEFAULT 'uploaded',
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_datasets_created_at ON datasets (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_datasets_status ON datasets (status);

-- Reports metadata table
CREATE TABLE IF NOT EXISTS reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    dataset_id UUID REFERENCES datasets(id) ON DELETE SET NULL,
    report_type VARCHAR(64) NOT NULL DEFAULT 'summary',
    status VARCHAR(32) NOT NULL DEFAULT 'ready',
    summary TEXT,
    metrics_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_created_at ON reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_dataset_id ON reports (dataset_id);

-- System audit events table
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type VARCHAR(100) NOT NULL,
    entity_type VARCHAR(64),
    entity_id UUID,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Automatic updated_at trigger
CREATE OR REPLACE FUNCTION trigger_set_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS set_datasets_timestamp ON datasets;
CREATE TRIGGER set_datasets_timestamp
    BEFORE UPDATE ON datasets
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_timestamp();

DROP TRIGGER IF EXISTS set_reports_timestamp ON reports;
CREATE TRIGGER set_reports_timestamp
    BEFORE UPDATE ON reports
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_timestamp();

