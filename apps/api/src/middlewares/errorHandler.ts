import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { sendError } from '../utils/apiResponse.js';

export function notFoundHandler(req: Request, res: Response): Response {
  return sendError(
    res,
    404,
    'ROUTE_NOT_FOUND',
    `Route ${req.method} ${req.originalUrl} does not exist.`
  );
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): Response {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      'Request validation failed.',
      err.flatten().fieldErrors
    );
  }

  if (err instanceof multer.MulterError) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return sendError(res, status, `UPLOAD_${err.code}`, err.message);
  }

  const unknownErr = err as Error;
  console.error('[Unhandled Error]', unknownErr);

  return sendError(
    res,
    500,
    'INTERNAL_SERVER_ERROR',
    env.nodeEnv === 'production'
      ? 'An unexpected internal error occurred.'
      : unknownErr?.message || 'An unexpected internal error occurred.'
  );
}

