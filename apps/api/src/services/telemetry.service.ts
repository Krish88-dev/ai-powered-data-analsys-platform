import crypto from 'node:crypto';
import { getMongoDb } from '../db/mongo.js';
import { isMongoActive, query } from '../db/pool.js';

export interface TelemetryEventInput {
  ownerId?: string;
  eventType: 'api_request' | 'ai_workflow' | 'sql_query' | 'ml_task' | 'error';
  endpoint?: string;
  statusCode?: number;
  latencyMs?: number;
  agentExecutionMs?: number;
  queryExecutionMs?: number;
  llmTokensUsed?: number;
  modelMetrics?: Record<string, unknown>;
  errorCode?: string;
}

export async function recordTelemetryEvent(input: TelemetryEventInput): Promise<void> {
  try {
    if (isMongoActive()) {
      const db = await getMongoDb();
      await db.collection('telemetry_events').insertOne({
        id: crypto.randomUUID(),
        owner_id: input.ownerId ?? null,
        event_type: input.eventType,
        endpoint: input.endpoint ?? null,
        status_code: input.statusCode ?? null,
        latency_ms: input.latencyMs ?? null,
        agent_execution_ms: input.agentExecutionMs ?? null,
        query_execution_ms: input.queryExecutionMs ?? null,
        llm_tokens_used: input.llmTokensUsed ?? 0,
        model_metrics: input.modelMetrics ?? {},
        error_code: input.errorCode ?? null,
        created_at: new Date().toISOString(),
      });
      return;
    }

    await query(
      `INSERT INTO telemetry_events (
         owner_id, event_type, endpoint, status_code, latency_ms,
         agent_execution_ms, query_execution_ms, llm_tokens_used, model_metrics, error_code
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        input.ownerId ?? null,
        input.eventType,
        input.endpoint ?? null,
        input.statusCode ?? null,
        input.latencyMs ?? null,
        input.agentExecutionMs ?? null,
        input.queryExecutionMs ?? null,
        input.llmTokensUsed ?? 0,
        JSON.stringify(input.modelMetrics ?? {}),
        input.errorCode ?? null,
      ]
    );
  } catch {
    // Telemetry failures must never disrupt primary user workflows
  }
}

export async function getMonitoringMetrics() {
  if (isMongoActive()) {
    const db = await getMongoDb();
    const col = db.collection('telemetry_events');
    const apiDocs = await col
      .find({ event_type: 'api_request' })
      .sort({ created_at: -1 })
      .limit(500)
      .toArray();
    const aiDocs = await col
      .find({ event_type: { $in: ['ai_workflow', 'ml_task', 'sql_query'] } })
      .sort({ created_at: -1 })
      .limit(500)
      .toArray();

    const apiLatencies = apiDocs
      .map((d) => Number(d.latency_ms))
      .filter((v) => Number.isFinite(v));
    const avgLatencyMs =
      apiLatencies.length > 0
        ? Math.round((apiLatencies.reduce((a, b) => a + b, 0) / apiLatencies.length) * 100) / 100
        : 0;
    const sorted = [...apiLatencies].sort((a, b) => a - b);
    const p95LatencyMs =
      sorted.length > 0
        ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] * 100) / 100
        : 0;
    const errorCount = apiDocs.filter((d) => Number(d.status_code ?? 0) >= 400).length;

    const totalLlmTokens = aiDocs.reduce((acc, d) => acc + Number(d.llm_tokens_used ?? 0), 0);
    const agentTimes = aiDocs
      .map((d) => Number(d.agent_execution_ms))
      .filter((v) => Number.isFinite(v) && v > 0);
    const queryTimes = aiDocs
      .map((d) => Number(d.query_execution_ms))
      .filter((v) => Number.isFinite(v) && v > 0);

    const avg = (arr: number[]) =>
      arr.length > 0 ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100 : 0;

    const recentModelRuns = await col
      .find(
        { event_type: 'ml_task' },
        { projection: { _id: 0, endpoint: 1, model_metrics: 1, latency_ms: 1, created_at: 1 } }
      )
      .sort({ created_at: -1 })
      .limit(10)
      .toArray();

    const recentErrors = await col
      .find(
        { $or: [{ status_code: { $gte: 400 } }, { error_code: { $ne: null } }] },
        { projection: { _id: 0, endpoint: 1, status_code: 1, error_code: 1, created_at: 1 } }
      )
      .sort({ created_at: -1 })
      .limit(10)
      .toArray();

    return {
      api: {
        totalRequests: apiDocs.length,
        avgLatencyMs,
        p95LatencyMs,
        errorCount,
      },
      ai: {
        totalRequests: aiDocs.length,
        totalLlmTokens,
        avgAgentExecutionMs: avg(agentTimes),
        avgQueryExecutionMs: avg(queryTimes),
        failedWorkflows: aiDocs.filter((d) => Boolean(d.error_code)).length,
      },
      recentModelRuns,
      recentErrors,
    };
  }

  const apiRes = await query<{
    total_requests: string;
    avg_latency_ms: string | null;
    error_count: string;
  }>(`
    SELECT
      COUNT(*)::text AS total_requests,
      AVG(latency_ms)::text AS avg_latency_ms,
      SUM(CASE WHEN status_code >= 400 OR event_type = 'error' THEN 1 ELSE 0 END)::text AS error_count
    FROM telemetry_events
    WHERE event_type = 'api_request'
  `);

  const aiRes = await query<{
    ai_requests: string;
    total_tokens: string;
    avg_agent_ms: string | null;
    avg_query_ms: string | null;
    ai_errors: string;
  }>(`
    SELECT
      COUNT(*)::text AS ai_requests,
      COALESCE(SUM(llm_tokens_used), 0)::text AS total_tokens,
      AVG(agent_execution_ms)::text AS avg_agent_ms,
      AVG(query_execution_ms)::text AS avg_query_ms,
      SUM(CASE WHEN error_code IS NOT NULL THEN 1 ELSE 0 END)::text AS ai_errors
    FROM telemetry_events
    WHERE event_type IN ('ai_workflow', 'ml_task', 'sql_query')
  `);

  const latenciesRes = await query<{ latency_ms: number }>(`
    SELECT latency_ms
    FROM telemetry_events
    WHERE event_type = 'api_request' AND latency_ms IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 200
  `);

  const sorted = latenciesRes.rows.map((r) => Number(r.latency_ms)).sort((a, b) => a - b);
  const p95Index = sorted.length > 0 ? Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95)) : 0;
  const p95LatencyMs = sorted.length > 0 ? Math.round(sorted[p95Index] * 100) / 100 : 0;

  const recentModelsRes = await query<{
    endpoint: string | null;
    model_metrics: Record<string, unknown>;
    latency_ms: number | null;
    created_at: string;
  }>(`
    SELECT endpoint, model_metrics, latency_ms, created_at
    FROM telemetry_events
    WHERE event_type = 'ml_task'
    ORDER BY created_at DESC
    LIMIT 10
  `);

  const recentErrorsRes = await query<{
    endpoint: string | null;
    status_code: number | null;
    error_code: string | null;
    created_at: string;
  }>(`
    SELECT endpoint, status_code, error_code, created_at
    FROM telemetry_events
    WHERE status_code >= 400 OR error_code IS NOT NULL
    ORDER BY created_at DESC
    LIMIT 10
  `);

  const round2 = (val: string | null | undefined) =>
    Math.round(Number(val ?? 0) * 100) / 100;

  return {
    api: {
      totalRequests: Number(apiRes.rows[0]?.total_requests ?? 0),
      avgLatencyMs: round2(apiRes.rows[0]?.avg_latency_ms),
      p95LatencyMs,
      errorCount: Number(apiRes.rows[0]?.error_count ?? 0),
    },
    ai: {
      totalRequests: Number(aiRes.rows[0]?.ai_requests ?? 0),
      totalLlmTokens: Number(aiRes.rows[0]?.total_tokens ?? 0),
      avgAgentExecutionMs: round2(aiRes.rows[0]?.avg_agent_ms),
      avgQueryExecutionMs: round2(aiRes.rows[0]?.avg_query_ms),
      failedWorkflows: Number(aiRes.rows[0]?.ai_errors ?? 0),
    },
    recentModelRuns: recentModelsRes.rows,
    recentErrors: recentErrorsRes.rows,
  };
}
