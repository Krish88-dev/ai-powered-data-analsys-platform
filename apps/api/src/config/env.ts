import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local apps/api/.env first, then fallback to monorepo root .env
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_PREFIX: z.string().default('/api/v1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().min(1).max(200).default(25),
  UPLOAD_DIR: z.string().default('./uploads'),
  AI_SERVICE_URL: z.string().url().default('http://localhost:8000'),
  API_ACCESS_TOKEN: z.string().optional(),
  AUTH_REQUIRED: z
    .string()
    .optional()
    .transform((v) => v === 'true'),
  JWT_ACCESS_SECRET: z.string().optional(),
  JWT_REFRESH_SECRET: z.string().optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  MONGODB_URI: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  POSTGRES_HOST: z.string().default('localhost'),
  POSTGRES_PORT: z.coerce.number().int().default(5432),
  POSTGRES_DB: z.string().default('datalens_ai'),
  POSTGRES_USER: z.string().optional(),
  POSTGRES_PASSWORD: z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;

if (
  data.NODE_ENV === 'production' &&
  data.AUTH_REQUIRED &&
  (!data.JWT_ACCESS_SECRET ||
    !data.JWT_REFRESH_SECRET ||
    data.JWT_ACCESS_SECRET.includes('replace_with'))
) {
  console.error('Production AUTH_REQUIRED=true requires strong JWT_ACCESS_SECRET and JWT_REFRESH_SECRET.');
  process.exit(1);
}

// Ephemeral runtime fallback only for local dev/test when secrets are omitted
const ephemeralAccessSecret = crypto.randomBytes(32).toString('hex');
const ephemeralRefreshSecret = crypto.randomBytes(32).toString('hex');

export const env = {
  nodeEnv: data.NODE_ENV,
  port: data.PORT ?? data.API_PORT,
  apiPrefix: data.API_PREFIX,
  corsOrigins: data.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean),
  maxUploadSizeBytes: data.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
  uploadDir: path.resolve(__dirname, '../../', data.UPLOAD_DIR),
  aiServiceUrl: data.AI_SERVICE_URL.replace(/\/$/, ''),
  apiAccessToken: data.API_ACCESS_TOKEN || undefined,
  authRequired: Boolean(data.AUTH_REQUIRED),
  jwtAccessSecret: data.JWT_ACCESS_SECRET || ephemeralAccessSecret,
  jwtRefreshSecret: data.JWT_REFRESH_SECRET || ephemeralRefreshSecret,
  jwtAccessExpiresIn: data.JWT_ACCESS_EXPIRES_IN,
  jwtRefreshExpiresDays: data.JWT_REFRESH_EXPIRES_DAYS,
  database: {
    mongoUri:
      data.MONGODB_URI ||
      (data.DATABASE_URL && /^mongodb(\+srv)?:\/\//i.test(data.DATABASE_URL)
        ? data.DATABASE_URL
        : undefined),
    connectionString:
      data.DATABASE_URL && !/^mongodb(\+srv)?:\/\//i.test(data.DATABASE_URL)
        ? data.DATABASE_URL
        : undefined,
    host: data.POSTGRES_HOST,
    port: data.POSTGRES_PORT,
    name: data.POSTGRES_DB,
    user: data.POSTGRES_USER || undefined,
    password: data.POSTGRES_PASSWORD || undefined,
  },
} as const;
