import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DataType, newDb } from 'pg-mem';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { setTestQueryRunner } from '../src/db/pool.js';

async function waitForAiService(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for FastAPI test server');
}

describe('Phase 2: Express <-> FastAPI AI Endpoints Integration', () => {
  let apiServer: http.Server;
  let apiBaseUrl: string;
  let aiProcess: ChildProcess | null = null;
  const originalAiUrl = env.aiServiceUrl;
  const originalUploadDir = env.uploadDir;
  let tempUploadDir: string;
  const aiTestPort = 18124;
  let uploadedDatasetId: string;

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'datalens-ai-test-'));
    (env as { uploadDir: string }).uploadDir = tempUploadDir;
    const mem = newDb();
    mem.public.registerFunction({
      name: 'gen_random_uuid',
      returns: DataType.uuid,
      implementation: () => crypto.randomUUID(),
      impure: true,
    });

    mem.public.none(`
      CREATE TYPE dataset_status AS ENUM ('uploaded', 'validated', 'queued', 'archived', 'error');
      CREATE TABLE datasets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
        name VARCHAR(255) NOT NULL,
        original_filename VARCHAR(255) NOT NULL,
        file_format VARCHAR(32) NOT NULL,
        mime_type VARCHAR(128),
        file_size_bytes BIGINT NOT NULL DEFAULT 0,
        file_hash VARCHAR(64),
        row_count INTEGER,
        column_count INTEGER,
        missing_values_count INTEGER NOT NULL DEFAULT 0,
        duplicate_rows_count INTEGER NOT NULL DEFAULT 0,
        numerical_columns_count INTEGER NOT NULL DEFAULT 0,
        categorical_columns_count INTEGER NOT NULL DEFAULT 0,
        columns_schema JSONB NOT NULL DEFAULT '[]'::jsonb,
        profile_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
        storage_path VARCHAR(512),
        status dataset_status NOT NULL DEFAULT 'uploaded',
        description TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE ai_conversations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
        dataset_id UUID NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE ai_messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id UUID NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
        role VARCHAR(32) NOT NULL,
        content TEXT NOT NULL,
        generated_sql TEXT,
        analysis_result JSONB NOT NULL DEFAULT '{}'::jsonb,
        chart_config JSONB,
        insights JSONB,
        workflow_trace JSONB NOT NULL DEFAULT '[]'::jsonb,
        status VARCHAR(32) NOT NULL DEFAULT 'completed',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const pgAdapter = mem.adapters.createPg();
    const pool = new pgAdapter.Pool();
    setTestQueryRunner((text, params) => pool.query(text, params));

    const aiDir = path.resolve(process.cwd(), '../ai-service');
    const pythonExe =
      process.platform === 'win32'
        ? path.join(aiDir, '.venv', 'Scripts', 'python.exe')
        : path.join(aiDir, '.venv', 'bin', 'python');

    aiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(aiTestPort)],
      {
        cwd: aiDir,
        stdio: 'ignore',
        env: {
          ...process.env,
          LLM_PROVIDER_API_KEY: '',
          GEMINI_API_KEY: '',
          OPENAI_API_KEY: '',
        },
      }
    );

    (env as { aiServiceUrl: string }).aiServiceUrl = `http://127.0.0.1:${aiTestPort}`;
    await waitForAiService(`http://127.0.0.1:${aiTestPort}`);

    const app = createApp();
    apiServer = http.createServer(app);
    await new Promise<void>((resolve) => {
      apiServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = apiServer.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind Express test server');
    }
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;

    // Upload a real dataset for AI tests
    const csv = [
      'month,region,revenue,units',
      '2026-01-01,North,400,10',
      '2026-02-01,South,600,15',
      '2026-03-01,North,800,20',
    ].join('\n');
    const form = new FormData();
    form.append('name', 'Phase 2 Revenue');
    form.append('file', new Blob([csv], { type: 'text/csv' }), 'phase2.csv');
    const uploadRes = await fetch(`${apiBaseUrl}/api/datasets/upload`, {
      method: 'POST',
      headers: { 'X-Workspace-Id': 'ws-one' },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadJson = (await uploadRes.json()) as { data: { id: string } };
    uploadedDatasetId = uploadJson.data.id;
  });

  after(async () => {
    // Delete dataset so disk upload is cleaned up
    if (uploadedDatasetId) {
      await fetch(`${apiBaseUrl}/api/datasets/${uploadedDatasetId}`, {
        method: 'DELETE',
        headers: { 'X-Workspace-Id': 'ws-one' },
      });
    }

    setTestQueryRunner(null);
    (env as { aiServiceUrl: string }).aiServiceUrl = originalAiUrl;
    (env as { uploadDir: string }).uploadDir = originalUploadDir;

    await new Promise<void>((resolve, reject) => {
      apiServer.close((err) => (err ? reject(err) : resolve()));
    });

    if (aiProcess && !aiProcess.killed) {
      aiProcess.kill('SIGTERM');
    }
    await fs.rm(tempUploadDir, { recursive: true, force: true });
  });

  it('POST /api/ai/analyze computes real Pandas/NumPy statistics across Express -> FastAPI', async () => {
    const res = await fetch(`${apiBaseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Workspace-Id': 'ws-one',
      },
      body: JSON.stringify({
        datasetId: uploadedDatasetId,
        operations: ['summary', 'correlations', 'trends'],
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      success: boolean;
      data: {
        statistics: { total_records: number };
        python_analysis: {
          summary: { numeric_summary: { revenue: { sum: number } } };
          correlations: { pairs: Array<{ pearson_r: number }> };
        };
      };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.statistics.total_records, 3);
    assert.equal(body.data.python_analysis.summary.numeric_summary.revenue.sum, 1800);
    assert.equal(body.data.python_analysis.correlations.pairs[0].pearson_r, 1.0);
  });

  it('POST /api/ai/chat propagates 503 LLM_NOT_CONFIGURED transparently and stores user conversation', async () => {
    const chatRes = await fetch(`${apiBaseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Workspace-Id': 'ws-one',
      },
      body: JSON.stringify({
        datasetId: uploadedDatasetId,
        question: 'What is the total revenue?',
        stream: false,
      }),
    });
    assert.equal(chatRes.status, 503);
    const errBody = (await chatRes.json()) as { error: { code: string } };
    assert.equal(errBody.error.code, 'LLM_NOT_CONFIGURED');

    // Verify conversation history & workspace isolation
    const historyRes = await fetch(`${apiBaseUrl}/api/ai/history`, {
      headers: { 'X-Workspace-Id': 'ws-one' },
    });
    assert.equal(historyRes.status, 200);
    const historyBody = (await historyRes.json()) as {
      data: Array<{ id: string; dataset_id: string }>;
    };
    assert.equal(historyBody.data.length, 1);

    const convId = historyBody.data[0].id;
    const convRes = await fetch(`${apiBaseUrl}/api/ai/conversations/${convId}`, {
      headers: { 'X-Workspace-Id': 'ws-one' },
    });
    assert.equal(convRes.status, 200);

    const forbiddenConv = await fetch(`${apiBaseUrl}/api/ai/conversations/${convId}`, {
      headers: { 'X-Workspace-Id': 'ws-two' },
    });
    assert.equal(forbiddenConv.status, 403);
  });

  it('rejects cross-workspace dataset access on /api/ai/analyze', async () => {
    const res = await fetch(`${apiBaseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Workspace-Id': 'ws-two',
      },
      body: JSON.stringify({ datasetId: uploadedDatasetId }),
    });
    assert.equal(res.status, 403);
  });
});
