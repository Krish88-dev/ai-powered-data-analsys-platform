import { env } from '../config/env.js';
import { checkDatabaseHealth, type DatabaseHealth } from '../db/pool.js';

export interface DownstreamHealth {
  status: 'connected' | 'unreachable';
  latencyMs?: number;
  url: string;
  message?: string;
}

export interface SystemHealthReport {
  service: string;
  version: string;
  status: 'healthy' | 'degraded';
  environment: string;
  uptimeSeconds: number;
  dependencies: {
    database: DatabaseHealth;
    aiService: DownstreamHealth;
  };
}

async function checkAiServiceHealth(): Promise<DownstreamHealth> {
  const start = performance.now();
  try {
    const response = await fetch(`${env.aiServiceUrl}/health`, {
      method: 'GET',
      signal: AbortSignal.timeout(2000),
      headers: { Accept: 'application/json' },
    });

    const latencyMs = Math.round(performance.now() - start);
    if (!response.ok) {
      return {
        status: 'unreachable',
        latencyMs,
        url: env.aiServiceUrl,
        message: `HTTP ${response.status}`,
      };
    }

    return {
      status: 'connected',
      latencyMs,
      url: env.aiServiceUrl,
    };
  } catch (err) {
    return {
      status: 'unreachable',
      latencyMs: Math.round(performance.now() - start),
      url: env.aiServiceUrl,
      message: (err as Error).name === 'TimeoutError' ? 'Request timed out' : 'Service offline',
    };
  }
}

export async function getSystemHealth(): Promise<SystemHealthReport> {
  const [database, aiService] = await Promise.all([
    checkDatabaseHealth(),
    checkAiServiceHealth(),
  ]);

  const isHealthy = database.status === 'connected' && aiService.status === 'connected';

  return {
    service: 'datalens-api',
    version: '0.1.0',
    status: isHealthy ? 'healthy' : 'degraded',
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    dependencies: {
      database,
      aiService,
    },
  };
}

