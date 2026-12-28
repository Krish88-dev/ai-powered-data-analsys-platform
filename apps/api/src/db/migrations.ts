import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { getPool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Works in both monorepo dev (apps/api/src/db) and built Docker image (apps/api/dist/db)
const MIGRATIONS_DIR = path.resolve(__dirname, '../../../../database/migrations');

export async function runMigrations(): Promise<void> {
  // Skip PostgreSQL migrations when MongoDB is configured or no DB is configured
  if (env.database.mongoUri) {
    return;
  }

  const pool = getPool();
  if (!pool) return;

  try {
    const entries = await fs.readdir(MIGRATIONS_DIR).catch(() => [] as string[]);
    const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort();
    if (sqlFiles.length === 0) {
      return;
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS _schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const appliedRes = await pool.query<{ filename: string }>(
      'SELECT filename FROM _schema_migrations'
    );
    const applied = new Set(appliedRes.rows.map((r) => r.filename));

    for (const file of sqlFiles) {
      if (applied.has(file)) continue;
      const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO _schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.info(`[Migrations] Applied ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`[Migrations] Failed applying ${file}:`, (err as Error).message);
        throw err;
      } finally {
        client.release();
      }
    }
  } catch (err) {
    console.error('[Migrations] Error running startup migrations:', (err as Error).message);
  }
}
