import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { env } from '../config/env.js';
import { ServiceUnavailableError } from '../utils/AppError.js';
import { checkMongoHealth, closeMongo } from './mongo.js';

export type QueryExecutor = <T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
) => Promise<QueryResult<T>>;

let pool: Pool | null = null;
let testQueryRunner: QueryExecutor | null = null;

export function setTestQueryRunner(runner: QueryExecutor | null): void {
  testQueryRunner = runner;
}

export function isMongoActive(): boolean {
  return Boolean(!testQueryRunner && env.database.mongoUri);
}

function isDatabaseConfigured(): boolean {
  return Boolean(
    testQueryRunner ||
      env.database.connectionString ||
      (env.database.user && env.database.password)
  );
}

export function getPool(): Pool | null {
  if (!isDatabaseConfigured() || testQueryRunner) {
    return null;
  }

  if (!pool) {
    const useSsl =
      Boolean(env.database.connectionString) &&
      (env.database.connectionString!.includes('sslmode=require') ||
        env.database.connectionString!.includes('render.com') ||
        (env.nodeEnv === 'production' && !env.database.connectionString!.includes('localhost')));

    pool = new Pool({
      connectionString: env.database.connectionString,
      host: env.database.connectionString ? undefined : env.database.host,
      port: env.database.connectionString ? undefined : env.database.port,
      database: env.database.connectionString ? undefined : env.database.name,
      user: env.database.connectionString ? undefined : env.database.user,
      password: env.database.connectionString ? undefined : env.database.password,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });

    pool.on('error', (err) => {
      console.error('[PostgreSQL Pool Error]', err.message);
    });
  }

  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  if (testQueryRunner) {
    return testQueryRunner<T>(text, params);
  }

  const dbPool = getPool();
  if (!dbPool) {
    throw new ServiceUnavailableError(
      'PostgreSQL is not configured. Set DATABASE_URL or POSTGRES_* variables in .env.'
    );
  }

  try {
    return await dbPool.query<T>(text, params);
  } catch (err) {
    const error = err as Error & { code?: string };
    if (
      error.code === 'ECONNREFUSED' ||
      error.code === 'ENOTFOUND' ||
      error.code === 'ETIMEDOUT' ||
      error.code === '28P01'
    ) {
      throw new ServiceUnavailableError(
        'Unable to connect to PostgreSQL database.',
        env.nodeEnv === 'development' ? error.message : undefined
      );
    }
    throw err;
  }
}

export interface DatabaseHealth {
  status: 'connected' | 'disconnected' | 'unconfigured';
  latencyMs?: number;
  message?: string;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealth> {
  if (testQueryRunner) {
    const start = performance.now();
    await testQueryRunner('SELECT 1');
    return {
      status: 'connected',
      latencyMs: Math.round(performance.now() - start),
    };
  }

  if (isMongoActive()) {
    return checkMongoHealth();
  }

  const dbPool = getPool();
  if (!dbPool) {
    return {
      status: 'unconfigured',
      message: 'Database credentials not configured in environment.',
    };
  }

  const start = performance.now();
  try {
    await dbPool.query('SELECT 1');
    return {
      status: 'connected',
      latencyMs: Math.round(performance.now() - start),
    };
  } catch (err) {
    return {
      status: 'disconnected',
      latencyMs: Math.round(performance.now() - start),
      message: env.nodeEnv === 'development' ? (err as Error).message : 'Database unreachable',
    };
  }
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
  await closeMongo();
}
