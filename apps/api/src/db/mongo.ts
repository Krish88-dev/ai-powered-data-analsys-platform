import { MongoClient, type Db } from 'mongodb';
import { env } from '../config/env.js';
import { ServiceUnavailableError } from '../utils/AppError.js';

let client: MongoClient | null = null;
let dbInstance: Db | null = null;
let indexesEnsured = false;

async function ensureIndexes(db: Db): Promise<void> {
  if (indexesEnsured) return;
  indexesEnsured = true;
  try {
    await Promise.all([
      db.collection('users').createIndex({ email: 1 }, { unique: true }),
      db.collection('refresh_tokens').createIndex({ token_hash: 1 }, { unique: true }),
      db.collection('refresh_tokens').createIndex({ family_id: 1 }),
      db.collection('datasets').createIndex({ owner_id: 1, created_at: -1 }),
      db.collection('reports').createIndex({ owner_id: 1, created_at: -1 }),
      db.collection('custom_dashboards').createIndex({ owner_id: 1, updated_at: -1 }),
      db.collection('ai_conversations').createIndex({ owner_id: 1, updated_at: -1 }),
      db.collection('ai_messages').createIndex({ conversation_id: 1, created_at: 1 }),
      db.collection('telemetry_events').createIndex({ created_at: -1 }),
    ]);
  } catch {
    // Non-fatal index creation
  }
}

export async function getMongoDb(): Promise<Db> {
  const uri = env.database.mongoUri;
  if (!uri) {
    throw new ServiceUnavailableError('MongoDB URI is not configured.');
  }

  if (!client || !dbInstance) {
    try {
      client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
      await client.connect();
      // Extract db name from URI or fallback to datalens_ai
      const parsedDbName = new URL(uri).pathname.replace(/^\//, '');
      dbInstance = client.db(parsedDbName || 'datalens_ai');
      await ensureIndexes(dbInstance);
    } catch (err) {
      console.error('[MongoDB Connection Error]', (err as Error).message);
      client = null;
      dbInstance = null;
      throw new ServiceUnavailableError(
        'Unable to connect to MongoDB.',
        env.nodeEnv === 'development' ? (err as Error).message : undefined
      );
    }
  }

  return dbInstance;
}

export async function checkMongoHealth(): Promise<{
  status: 'connected' | 'disconnected' | 'unconfigured';
  latencyMs?: number;
  message?: string;
}> {
  if (!env.database.mongoUri) {
    return { status: 'unconfigured', message: 'MONGODB_URI not configured.' };
  }
  const start = performance.now();
  try {
    const db = await getMongoDb();
    await db.command({ ping: 1 });
    return {
      status: 'connected',
      latencyMs: Math.round(performance.now() - start),
      message: 'MongoDB connected',
    };
  } catch (err) {
    return {
      status: 'disconnected',
      latencyMs: Math.round(performance.now() - start),
      message: env.nodeEnv === 'development' ? (err as Error).message : 'MongoDB unreachable',
    };
  }
}

export async function closeMongo(): Promise<void> {
  if (client) {
    await client.close();
    client = null;
    dbInstance = null;
    indexesEnsured = false;
  }
}

