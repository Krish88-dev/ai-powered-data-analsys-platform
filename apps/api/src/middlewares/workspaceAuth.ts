import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { verifyAccessToken, type UserRole } from '../services/auth.service.js';
import { BadRequestError, ForbiddenError, UnauthorizedError } from '../utils/AppError.js';

const WORKSPACE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export function workspaceAuthMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.header('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  // 1. Optional legacy static API access token check
  if (env.apiAccessToken) {
    const expectedBuf = Buffer.from(env.apiAccessToken, 'utf8');
    const receivedBuf = Buffer.from(bearerToken, 'utf8');
    if (
      !bearerToken ||
      expectedBuf.length !== receivedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, receivedBuf)
    ) {
      throw new UnauthorizedError('Valid bearer token is required to access this resource.');
    }
  } else if (bearerToken) {
    // 2. JWT Authentication when Bearer token is provided
    const payload = verifyAccessToken(bearerToken);
    res.locals.user = {
      id: payload.sub,
      email: payload.email,
      fullName: payload.fullName,
      role: payload.role,
    };
    res.locals.ownerId = payload.sub;
    next();
    return;
  }

  // 3. Enforce strict JWT requirement when AUTH_REQUIRED=true
  if (env.authRequired) {
    throw new UnauthorizedError('Authentication required. Please sign in.');
  }

  // 4. Open local workspace mode (Phase 1/2 compatibility)
  const rawWorkspaceId = req.header('x-workspace-id')?.trim();
  if (rawWorkspaceId && !WORKSPACE_ID_PATTERN.test(rawWorkspaceId)) {
    throw new BadRequestError('Invalid X-Workspace-Id header format.');
  }

  res.locals.ownerId = rawWorkspaceId || 'default-workspace';
  res.locals.user = {
    id: res.locals.ownerId,
    email: 'workspace@local.dev',
    fullName: 'Local Workspace',
    role: 'admin' as UserRole,
  };
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    const user = res.locals.user as { role?: UserRole } | undefined;
    const role = user?.role;
    if (!role || !allowedRoles.includes(role)) {
      throw new ForbiddenError(
        `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`
      );
    }
    next();
  };
}
