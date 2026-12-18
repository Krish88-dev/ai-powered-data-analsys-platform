import { Router } from 'express';
import { getSystemHealth } from '../services/health.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const healthRouter = Router();

healthRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const health = await getSystemHealth();
    return sendSuccess(res, health, 200);
  })
);

