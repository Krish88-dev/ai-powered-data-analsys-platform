import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { requestContextMiddleware } from './middlewares/requestId.js';
import { telemetryMiddleware } from './middlewares/telemetry.js';
import { apiV1Router } from './routes/index.js';
import { getSystemHealth } from './services/health.service.js';
import { sendSuccess } from './utils/apiResponse.js';
import { asyncHandler } from './utils/asyncHandler.js';

export function createApp() {
  const app = express();

  // Trust reverse proxy (Nginx / AWS ALB) for accurate IP rate limiting
  app.set('trust proxy', 1);

  // Disable X-Powered-By & apply security headers
  app.disable('x-powered-by');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  // Strict CORS policy (allow loopback aliases in non-production for localhost vs 127.0.0.1)
  const allowedOrigins = new Set(env.corsOrigins);
  if (env.nodeEnv !== 'production') {
    for (const o of env.corsOrigins) {
      if (o.includes('://localhost')) {
        allowedOrigins.add(o.replace('://localhost', '://127.0.0.1'));
        allowedOrigins.add(o.replace('://localhost', '://[::1]'));
      }
    }
  }

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'X-Workspace-Id'],
    })
  );

  // Rate limiting for API protection
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: {
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests from this IP, please try again later.',
        },
        timestamp: new Date().toISOString(),
      },
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(requestContextMiddleware);
  app.use(telemetryMiddleware);

  // Root health endpoint
  app.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const health = await getSystemHealth();
      return sendSuccess(res, health, 200);
    })
  );

  // Strict rate limiting on authentication endpoints
  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: {
        code: 'AUTH_RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts. Please try again later.',
      },
      timestamp: new Date().toISOString(),
    },
  });
  app.use(`${env.apiPrefix}/auth`, authRateLimiter);
  if (env.apiPrefix !== '/api') {
    app.use('/api/auth', authRateLimiter);
  }

  // Versioned REST API and /api alias
  app.use(env.apiPrefix, apiV1Router);
  if (env.apiPrefix !== '/api') {
    app.use('/api', apiV1Router);
  }

  // 404 and centralized error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

