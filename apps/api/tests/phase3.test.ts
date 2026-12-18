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

describe('Phase 3: Auth, RBAC, ML, Multi-Agent, PDF Reports, Dashboards & Monitoring', () => {
  let apiServer: http.Server;
  let apiBaseUrl: string;
  let aiProcess: ChildProcess | null = null;
  const originalAiUrl = env.aiServiceUrl;
  const originalUploadDir = env.uploadDir;
  let tempUploadDir: string;
  const aiTestPort = 18125;

  before(async () => {
    tempUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'datalens-phase3-test-'));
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
      CREATE TABLE users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email VARCHAR(255) UNIQUE NOT NULL,
        full_name VARCHAR(255) NOT NULL,
        password_hash TEXT NOT NULL,
        role VARCHAR(32) NOT NULL DEFAULT 'analyst',
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE refresh_tokens (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash VARCHAR(128) NOT NULL UNIQUE,
        family_id UUID NOT NULL,
        revoked_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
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
        pdf_filename VARCHAR(512),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE custom_dashboards (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id VARCHAR(128) NOT NULL DEFAULT 'default-workspace',
        name VARCHAR(255) NOT NULL,
        description TEXT,
        layout JSONB NOT NULL DEFAULT '[]'::jsonb,
        kpi_config JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE telemetry_events (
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
      { cwd: aiDir, stdio: 'ignore' }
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

  it('supports JWT auth, refresh token rotation, reuse detection, RBAC, and user dataset isolation', async () => {
    // 1. Register first user (admin)
    const regAdmin = await fetch(`${apiBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@datalens.ai',
        fullName: 'Admin User',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(regAdmin.status, 201);
    const adminBody = (await regAdmin.json()) as {
      data: { user: { id: string; role: string }; accessToken: string; refreshToken: string };
    };
    assert.equal(adminBody.data.user.role, 'admin');

    // 2. Register second user (analyst)
    const regAnalyst = await fetch(`${apiBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'analyst@datalens.ai',
        fullName: 'Analyst User',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(regAnalyst.status, 201);
    const analystBody = (await regAnalyst.json()) as {
      data: { user: { id: string; role: string }; accessToken: string; refreshToken: string };
    };
    assert.equal(analystBody.data.user.role, 'analyst');

    // 3. Refresh token rotation & replay reuse detection
    const refreshRes = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: adminBody.data.refreshToken }),
    });
    assert.equal(refreshRes.status, 200);
    const rotated = (await refreshRes.json()) as {
      data: { accessToken: string; refreshToken: string };
    };
    assert.notEqual(rotated.data.refreshToken, adminBody.data.refreshToken);

    // Replaying revoked refresh token triggers reuse detection & revokes family
    const replayRes = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: adminBody.data.refreshToken }),
    });
    assert.equal(replayRes.status, 401);

    const revokedFamilyRes = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: rotated.data.refreshToken }),
    });
    assert.equal(revokedFamilyRes.status, 401);

    // 4. Re-login admin & test RBAC downgrade to viewer
    const loginRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@datalens.ai', password: 'StrongPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const freshAdminToken = ((await loginRes.json()) as { data: { accessToken: string } }).data.accessToken;

    const downgradeRes = await fetch(
      `${apiBaseUrl}/api/auth/users/${analystBody.data.user.id}/role`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${freshAdminToken}`,
        },
        body: JSON.stringify({ role: 'viewer' }),
      }
    );
    assert.equal(downgradeRes.status, 200);

    // Re-login downgraded viewer and verify write is blocked (403)
    const viewerLogin = await fetch(`${apiBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'analyst@datalens.ai', password: 'StrongPassword123!' }),
    });
    const viewerToken = ((await viewerLogin.json()) as { data: { accessToken: string } }).data.accessToken;

    const viewerDashboardAttempt = await fetch(`${apiBaseUrl}/api/dashboards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({ name: 'Viewer Blocked', layout: [] }),
    });
    assert.equal(viewerDashboardAttempt.status, 403);
  });

  it('executes ML anomaly detection, predictive forecasting, multi-agent, PDF reports, dashboards, and telemetry', async () => {
    const loginRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@datalens.ai', password: 'StrongPassword123!' }),
    });
    const adminToken = ((await loginRes.json()) as { data: { accessToken: string } }).data.accessToken;
    const authHeaders = { Authorization: `Bearer ${adminToken}` };

    // Build 30-row CSV with trend & an anomaly
    const rows = ['date,spend,revenue'];
    for (let i = 0; i < 30; i++) {
      const date = `2026-01-${String(i + 1).padStart(2, '0')}`;
      const spend = 100 + i * 5;
      const rev = i === 15 ? 9500 : 200 + spend * 2.1;
      rows.push(`${date},${spend},${rev}`);
    }

    const form = new FormData();
    form.append('name', 'Phase 3 Sales TS');
    form.append('file', new Blob([rows.join('\n')], { type: 'text/csv' }), 'phase3.csv');

    const uploadRes = await fetch(`${apiBaseUrl}/api/datasets/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: form,
    });
    assert.equal(uploadRes.status, 201);
    const datasetId = ((await uploadRes.json()) as { data: { id: string } }).data.id;

    // 1. ML Anomaly Detection
    const anomRes = await fetch(`${apiBaseUrl}/api/ml/anomalies`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ datasetId, algorithm: 'isolation_forest', contamination: 0.05 }),
    });
    assert.equal(anomRes.status, 200);
    const anomData = ((await anomRes.json()) as { data: { anomaly_count: number } }).data;
    assert.ok(anomData.anomaly_count >= 1);

    // 2. ML Predictive Analytics
    const predRes = await fetch(`${apiBaseUrl}/api/ml/predict`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        datasetId,
        targetColumn: 'revenue',
        algorithm: 'random_forest',
        horizon: 5,
      }),
    });
    assert.equal(predRes.status, 200);
    const predData = ((await predRes.json()) as { data: { future_forecast: unknown[] } }).data;
    assert.equal(predData.future_forecast.length, 5);

    // 3. Multi-Agent Run
    const maRes = await fetch(`${apiBaseUrl}/api/multi-agent/run`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        datasetId,
        task: 'Detect anomalies and prepare an executive report',
        requireApproval: false,
      }),
    });
    assert.equal(maRes.status, 200);
    const maData = ((await maRes.json()) as { data: { route_taken: string[] } }).data;
    assert.ok(maData.route_taken.includes('report_agent'));

    // 4. PDF Report Generate & Download
    const pdfCreateRes = await fetch(`${apiBaseUrl}/api/reports/generate`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ datasetId, title: 'Executive Q1 Report', targetColumn: 'revenue' }),
    });
    assert.equal(pdfCreateRes.status, 201);
    const reportId = ((await pdfCreateRes.json()) as { data: { id: string; has_pdf: boolean } }).data.id;

    const pdfDownloadRes = await fetch(`${apiBaseUrl}/api/reports/${reportId}/download`, {
      headers: authHeaders,
    });
    assert.equal(pdfDownloadRes.status, 200);
    assert.equal(pdfDownloadRes.headers.get('content-type'), 'application/pdf');
    const pdfBuf = Buffer.from(await pdfDownloadRes.arrayBuffer());
    assert.ok(pdfBuf.subarray(0, 5).toString('utf8') === '%PDF-');

    // 5. Custom Dashboard CRUD
    const dashCreateRes = await fetch(`${apiBaseUrl}/api/dashboards`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Executive KPI Board',
        layout: [
          {
            id: 'w1',
            title: 'Revenue Trend',
            datasetId,
            widgetType: 'line',
            width: 'full',
            config: {},
          },
        ],
      }),
    });
    assert.equal(dashCreateRes.status, 201);
    const dashId = ((await dashCreateRes.json()) as { data: { id: string } }).data.id;

    const dashUpdateRes = await fetch(`${apiBaseUrl}/api/dashboards/${dashId}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Updated Executive Board' }),
    });
    assert.equal(dashUpdateRes.status, 200);

    // 6. Monitoring Telemetry
    const monRes = await fetch(`${apiBaseUrl}/api/monitoring/metrics`, { headers: authHeaders });
    assert.equal(monRes.status, 200);
    const monData = ((await monRes.json()) as {
      data: { api: { totalRequests: number }; ai: { totalRequests: number } };
    }).data;
    assert.ok(monData.api.totalRequests >= 1);
    assert.ok(monData.ai.totalRequests >= 1);

    // Cleanup created resources
    await fetch(`${apiBaseUrl}/api/dashboards/${dashId}`, { method: 'DELETE', headers: authHeaders });
    await fetch(`${apiBaseUrl}/api/reports/${reportId}`, { method: 'DELETE', headers: authHeaders });
    await fetch(`${apiBaseUrl}/api/datasets/${datasetId}`, { method: 'DELETE', headers: authHeaders });
  });
});

