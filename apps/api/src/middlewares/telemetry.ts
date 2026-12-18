import type { NextFunction, Request, Response } from 'express';
import { recordTelemetryEvent } from '../services/telemetry.service.js';

export function telemetryMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  res.on('finish', () => {
    const path = req.originalUrl.split('?')[0];
    if (!path.startsWith('/api')) return;

    const latencyMs = Math.round((performance.now() - start) * 100) / 100;
    const ownerId = (res.locals.ownerId as string | undefined) ?? undefined;
    void recordTelemetryEvent({
      ownerId,
      eventType: 'api_request',
      endpoint: `${req.method} ${path}`,
      statusCode: res.statusCode,
      latencyMs,
      errorCode: res.statusCode >= 400 ? `HTTP_${res.statusCode}` : undefined,
    });
  });
  next();
}

