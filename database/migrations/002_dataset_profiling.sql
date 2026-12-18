-- ==============================================================================
-- DataLens AI - Step 2: Dataset Profiling & Access Scoping Migration
-- ==============================================================================

ALTER TABLE datasets
    ADD COLUMN IF NOT EXISTS owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
    ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64),
    ADD COLUMN IF NOT EXISTS missing_values_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS duplicate_rows_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS numerical_columns_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS categorical_columns_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS profile_summary JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_datasets_owner_id ON datasets (owner_id);

