import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

describe('DataLens Express API', () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /health returns standardized response envelope and security headers', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(res.headers.get('x-request-id'));

    const body = (await res.json()) as {
      success: boolean;
      data: { service: string; dependencies: { database: unknown; aiService: unknown } };
      timestamp: string;
    };

    assert.equal(body.success, true);
    assert.equal(body.data.service, 'datalens-api');
    assert.ok(body.data.dependencies.database);
    assert.ok(body.data.dependencies.aiService);
    assert.ok(body.timestamp);
  });

  it('GET /api/v1/health returns versioned health status', async () => {
    const res = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean; data: { version: string } };
    assert.equal(body.success, true);
    assert.equal(body.data.version, '0.1.0');
  });

  it('GET /api/v1/unknown-route returns standardized 404 error', async () => {
    const res = await fetch(`${baseUrl}/api/v1/unknown-route`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string; message: string };
    };
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'ROUTE_NOT_FOUND');
  });

  it('GET /api/v1/datasets/not-a-uuid returns 400 VALIDATION_ERROR', async () => {
    const res = await fetch(`${baseUrl}/api/v1/datasets/not-a-uuid`);
    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string };
    };
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  });

  it('POST /api/v1/datasets without file returns 400 BAD_REQUEST', async () => {
    const res = await fetch(`${baseUrl}/api/v1/datasets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Missing File' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      success: boolean;
      error: { code: string };
    };
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'BAD_REQUEST');
  });
});

