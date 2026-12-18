import { Router } from 'express';
import { z } from 'zod';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import {
  getUserById,
  listUsers,
  loginUser,
  logoutSession,
  refreshSession,
  registerUser,
  updateUserRole,
} from '../services/auth.service.js';
import { UnauthorizedError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.string().email('Valid email is required'),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10, 'Refresh token is required'),
});

const roleUpdateSchema = z.object({
  role: z.enum(['admin', 'analyst', 'viewer']),
});

authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const body = registerSchema.parse(req.body);
    const result = await registerUser(body);
    return sendSuccess(res, result, 201);
  })
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const result = await loginUser(body);
    return sendSuccess(res, result, 200);
  })
);

authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);
    const result = await refreshSession(refreshToken);
    return sendSuccess(res, result, 200);
  })
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined;
    await logoutSession(refreshToken);
    return sendSuccess(res, { loggedOut: true }, 200);
  })
);

authRouter.get(
  '/me',
  workspaceAuthMiddleware,
  asyncHandler(async (req, res) => {
    const authHeader = req.header('authorization') || '';
    const user = res.locals.user as { id: string; email: string; fullName: string; role: string };
    if (!authHeader.startsWith('Bearer ')) {
      return sendSuccess(res, { ...user, mode: 'workspace' }, 200);
    }
    const dbUser = await getUserById(user.id);
    return sendSuccess(res, dbUser, 200);
  })
);

authRouter.get(
  '/users',
  workspaceAuthMiddleware,
  requireRole('admin'),
  asyncHandler(async (_req, res) => {
    const users = await listUsers();
    return sendSuccess(res, users, 200);
  })
);

authRouter.patch(
  '/users/:id/role',
  workspaceAuthMiddleware,
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const { role } = roleUpdateSchema.parse(req.body);
    if (res.locals.user?.id === id) {
      throw new UnauthorizedError('Administrators cannot downgrade their own active role.');
    }
    const updated = await updateUserRole(id, role);
    return sendSuccess(res, updated, 200);
  })
);

