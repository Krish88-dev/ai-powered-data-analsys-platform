import { Router } from 'express';
import { workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import { getOverviewMetrics } from '../services/dataset.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const analyticsRouter = Router();

analyticsRouter.use(workspaceAuthMiddleware);

analyticsRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const overview = await getOverviewMetrics(ownerId);
    return sendSuccess(res, overview, 200);
  })
);

