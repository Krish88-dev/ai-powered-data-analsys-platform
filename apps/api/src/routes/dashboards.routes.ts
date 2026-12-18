import { Router } from 'express';
import { z } from 'zod';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import {
  createDashboard,
  deleteDashboard,
  listDashboards,
  updateDashboard,
} from '../services/dashboard.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const dashboardsRouter = Router();

dashboardsRouter.use(workspaceAuthMiddleware);

const widgetSchema = z.object({
  id: z.string().min(1),
  title: z.string().trim().min(1).max(160),
  datasetId: z.string().uuid(),
  widgetType: z.enum(['bar', 'line', 'area', 'pie', 'kpi']),
  width: z.enum(['half', 'full']).default('half'),
  config: z.record(z.unknown()).default({}),
});

const createDashboardSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).optional(),
  layout: z.array(widgetSchema).default([]),
  kpiConfig: z.array(z.record(z.unknown())).optional(),
});

const updateDashboardSchema = createDashboardSchema.partial();

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid dashboard ID format'),
});

dashboardsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dashboards = await listDashboards(ownerId);
    return sendSuccess(res, dashboards, 200);
  })
);

dashboardsRouter.post(
  '/',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const body = createDashboardSchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const created = await createDashboard(ownerId, body);
    return sendSuccess(res, created, 201);
  })
);

dashboardsRouter.put(
  '/:id',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const body = updateDashboardSchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const updated = await updateDashboard(id, ownerId, body);
    return sendSuccess(res, updated, 200);
  })
);

dashboardsRouter.delete(
  '/:id',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    await deleteDashboard(id, ownerId);
    return sendSuccess(res, { id, deleted: true }, 200);
  })
);

