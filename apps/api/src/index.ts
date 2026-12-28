import { createApp } from './app.js';
import { env } from './config/env.js';
import { runMigrations } from './db/migrations.js';
import { closePool } from './db/pool.js';

const app = createApp();

const server = app.listen(env.port, () => {
  console.info(
    `[DataLens API] Running in ${env.nodeEnv} mode on http://localhost:${env.port}${env.apiPrefix}`
  );
  void runMigrations();
});

async function shutdown(signal: string) {
  console.info(`[DataLens API] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

