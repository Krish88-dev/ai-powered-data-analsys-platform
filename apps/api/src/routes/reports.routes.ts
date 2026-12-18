import { Router } from 'express';
import { z } from 'zod';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import {
  deleteReport,
  generatePdfReport,
  getReportById,
  getReportPdfFile,
  listReports,
} from '../services/report.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const reportsRouter = Router();

reportsRouter.use(workspaceAuthMiddleware);

const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid report ID format'),
});

const generatePdfSchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  title: z.string().trim().max(255).optional(),
  targetColumn: z.string().trim().max(128).optional(),
  aiInsights: z.record(z.unknown()).optional(),
});

reportsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { limit, offset } = paginationSchema.parse(req.query);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const result = await listReports(ownerId, limit, offset);
    return sendSuccess(res, result.items, 200, {
      total: result.total,
      limit: result.limit,
      offset: result.offset,
    });
  })
);

reportsRouter.post(
  '/generate',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const body = generatePdfSchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const created = await generatePdfReport({
      ownerId,
      datasetId: body.datasetId,
      title: body.title,
      targetColumn: body.targetColumn,
      aiInsights: body.aiInsights,
    });
    return sendSuccess(res, created, 201);
  })
);

reportsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const report = await getReportById(id, ownerId);
    return sendSuccess(res, report, 200);
  })
);

reportsRouter.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const { filePath, title } = await getReportPdfFile(id, ownerId);
    const safeFilename = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60) || 'report'}.pdf`;
    res.download(filePath, safeFilename);
  })
);

reportsRouter.delete(
  '/:id',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    await deleteReport(id, ownerId);
    return sendSuccess(res, { id, deleted: true }, 200);
  })
);
