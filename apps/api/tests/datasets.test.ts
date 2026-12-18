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

describe('Step 2: Dataset Upload, Profiling, Preview & Deletion E2E', () => {
  let apiServer: http.Server;
  let apiBaseUrl: string;
  let aiProcess: ChildProcess | null = null;
  const originalAiUrl = env.aiServiceUrl;
  const originalUploadDir = env.uploadDir;
  let tempUploadDir: string;
  const aiTestPort = 18123;

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'datalens-datasets-test-'));
    (env as { uploadDir: string }).uploadDir = tempUploadDir;
    // 1. Initialize pg-mem in-memory PostgreSQL with Phase 1 + Step 2 schema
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
      CREATE TABLE reports (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
        title VARCHAR(255) NOT NULL,
        dataset_id UUID,
        report_type VARCHAR(64) NOT NULL DEFAULT 'summary',
        status VARCHAR(32) NOT NULL DEFAULT 'ready',
        summary TEXT,
        metrics_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const pgAdapter = mem.adapters.createPg();
    const pool = new pgAdapter.Pool();
    setTestQueryRunner((text, params) => pool.query(text, params));

    // 2. Start real FastAPI Python Pandas service
    const aiDir = path.resolve(process.cwd(), '../ai-service');
    const pythonExe =
      process.platform === 'win32'
        ? path.join(aiDir, '.venv', 'Scripts', 'python.exe')
        : path.join(aiDir, '.venv', 'bin', 'python');

    aiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(aiTestPort)],
      { cwd: aiDir, stdio: 'ignore' }
    );

    (env as { aiServiceUrl: string }).aiServiceUrl = `http://127.0.0.1:${aiTestPort}`;
    await waitForAiService(`http://127.0.0.1:${aiTestPort}`);

    // 3. Start Express API server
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
  });

  after(async () => {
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

  it('uploads CSV, profiles with Pandas, stores in PostgreSQL, previews with search/pagination, enforces workspace access, and deletes cleanly', async () => {
    const csvData = [
      'id,customer,amount,region',
      '1,Alice,120.50,North',
      '2,Bob,85.00,South',
      '2,Bob,85.00,South',
      '3,Charlie,,East',
      '4,Diana,310.25,West',
    ].join('\n');

    const form = new FormData();
    form.append('name', 'Customer Orders Q1');
    form.append('description', 'Integration test CSV');
    form.append('file', new Blob([csvData], { type: 'text/csv' }), 'orders.csv');

    // 1. POST /api/datasets/upload
    const uploadRes = await fetch(`${apiBaseUrl}/api/datasets/upload`, {
      method: 'POST',
      headers: { 'X-Workspace-Id': 'workspace-alpha' },
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const uploadBody = (await uploadRes.json()) as {
      success: boolean;
      data: {
        id: string;
        name: string;
        row_count: number;
        column_count: number;
        missing_values_count: number;
        duplicate_rows_count: number;
        numerical_columns_count: number;
        categorical_columns_count: number;
        storage_path?: string;
        profile_summary: { columns: Array<{ name: string }> };
      };
    };

    assert.equal(uploadBody.success, true);
    assert.equal(uploadBody.data.name, 'Customer Orders Q1');
    assert.equal(uploadBody.data.row_count, 5);
    assert.equal(uploadBody.data.column_count, 4);
    assert.equal(uploadBody.data.missing_values_count, 1);
    assert.equal(uploadBody.data.duplicate_rows_count, 1);
    assert.equal(uploadBody.data.numerical_columns_count, 2);
    assert.equal(uploadBody.data.categorical_columns_count, 2);
    assert.equal(uploadBody.data.storage_path, undefined); // Never leak internal disk path
    assert.equal(uploadBody.data.profile_summary.columns.length, 4);

    const datasetId = uploadBody.data.id;

    // 2. GET /api/datasets (list with search & pagination)
    const listRes = await fetch(
      `${apiBaseUrl}/api/datasets?search=Orders&page=1&limit=10`,
      { headers: { 'X-Workspace-Id': 'workspace-alpha' } }
    );
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as {
      success: boolean;
      data: Array<{ id: string }>;
      meta: { total: number; page: number };
    };
    assert.equal(listBody.data.length, 1);
    assert.equal(listBody.data[0].id, datasetId);
    assert.equal(listBody.meta.total, 1);

    // 3. GET /api/datasets/:id (authorized vs unauthorized workspace)
    const detailRes = await fetch(`${apiBaseUrl}/api/datasets/${datasetId}`, {
      headers: { 'X-Workspace-Id': 'workspace-alpha' },
    });
    assert.equal(detailRes.status, 200);

    const forbiddenRes = await fetch(`${apiBaseUrl}/api/datasets/${datasetId}`, {
      headers: { 'X-Workspace-Id': 'workspace-beta' },
    });
    assert.equal(forbiddenRes.status, 403);

    // 4. GET /api/datasets/:id/preview (pagination + search)
    const previewRes = await fetch(
      `${apiBaseUrl}/api/datasets/${datasetId}/preview?page=1&limit=2&search=Bob`,
      { headers: { 'X-Workspace-Id': 'workspace-alpha' } }
    );
    assert.equal(previewRes.status, 200);
    const previewBody = (await previewRes.json()) as {
      success: boolean;
      data: {
        columns: string[];
        rows: Array<{ customer: string }>;
        filtered_rows: number;
        total_rows: number;
      };
    };
    assert.equal(previewBody.data.total_rows, 5);
    assert.equal(previewBody.data.filtered_rows, 2);
    assert.equal(previewBody.data.rows.length, 2);
    assert.equal(previewBody.data.rows[0].customer, 'Bob');

    // 5. DELETE /api/datasets/:id
    const filesBeforeDelete = await fs.readdir(env.uploadDir);
    const deleteRes = await fetch(`${apiBaseUrl}/api/datasets/${datasetId}`, {
      method: 'DELETE',
      headers: { 'X-Workspace-Id': 'workspace-alpha' },
    });
    assert.equal(deleteRes.status, 200);

    const filesAfterDelete = await fs.readdir(env.uploadDir);
    assert.equal(filesAfterDelete.length, Math.max(0, filesBeforeDelete.length - 1));

    const notFoundRes = await fetch(`${apiBaseUrl}/api/datasets/${datasetId}`, {
      headers: { 'X-Workspace-Id': 'workspace-alpha' },
    });
    assert.equal(notFoundRes.status, 404);
  });

  it('rejects spoofed executable file masquerading as .xlsx and leaves no orphaned file', async () => {
    const filesBefore = await fs.readdir(env.uploadDir);
    const form = new FormData();
    form.append('name', 'Malicious File');
    form.append(
      'file',
      new Blob([Buffer.from('MZ\x90\x00FakeExecutable')], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'payload.xlsx'
    );

    const res = await fetch(`${apiBaseUrl}/api/datasets/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { success: boolean; error: { code: string } };
    assert.equal(body.success, false);

    const filesAfter = await fs.readdir(env.uploadDir);
    assert.equal(filesAfter.length, filesBefore.length);
  });

  it('rejects unsupported file extensions like .exe', async () => {
    const form = new FormData();
    form.append('file', new Blob(['binary'], { type: 'application/octet-stream' }), 'run.exe');

    const res = await fetch(`${apiBaseUrl}/api/datasets/upload`, {
      method: 'POST',
      body: form,
    });
    assert.equal(res.status, 400);
  });
});

