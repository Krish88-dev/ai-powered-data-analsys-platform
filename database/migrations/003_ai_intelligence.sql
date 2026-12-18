-- ==============================================================================
-- DataLens AI - Phase 2: AI Conversations & Query History Migration
-- ==============================================================================

CREATE TABLE IF NOT EXISTS ai_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
    dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_owner_updated
    ON ai_conversations (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_conversations_dataset_id
    ON ai_conversations (dataset_id);

CREATE TABLE IF NOT EXISTS ai_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
    role VARCHAR(32) NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    generated_sql TEXT,
    analysis_result JSONB NOT NULL DEFAULT '{}'::jsonb,
    chart_config JSONB,
    insights JSONB,
    workflow_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
    status VARCHAR(32) NOT NULL DEFAULT 'completed',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation_created
    ON ai_messages (conversation_id, created_at ASC);

DROP TRIGGER IF EXISTS set_ai_conversations_timestamp ON ai_conversations;
CREATE TRIGGER set_ai_conversations_timestamp
    BEFORE UPDATE ON ai_conversations
    FOR EACH ROW
    EXECUTE FUNCTION trigger_set_timestamp();

