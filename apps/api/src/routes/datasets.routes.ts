import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { datasetUploadMiddleware } from '../middlewares/upload.js';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import {
  createDataset,
  deleteDataset,
  getDatasetById,
  getDatasetPreview,
  listDatasets,
  reprofileDataset,
} from '../services/dataset.service.js';
import { BadRequestError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const datasetsRouter = Router();

datasetsRouter.use(workspaceAuthMiddleware);

const listQuerySchema = z.object({
  search: z.string().optional(),
  status: z.enum(['all', 'uploaded', 'validated', 'queued', 'archived', 'error']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const previewQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().optional(),
});

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid dataset ID format'),
});

const createDatasetBodySchema = z.object({
  name: z.string().trim().min(1, 'Dataset name is required').max(255),
  description: z.string().trim().max(2000).optional(),
});

async function handleDatasetUpload(req: Request, res: Response) {
  if (!req.file) {
    throw new BadRequestError('A dataset file is required under field "file".');
  }

  const fallbackName = req.file.originalname.replace(/\.[^/.]+$/, '') || 'Untitled Dataset';
  const body = createDatasetBodySchema.parse({
    name: req.body?.name || fallbackName,
    description: req.body?.description || undefined,
  });

  const ownerId = (res.locals.ownerId as string) || 'default-workspace';
  const created = await createDataset({
    ownerId,
    name: body.name,
    description: body.description,
    file: req.file,
  });

  return sendSuccess(res, created, 201);
}

datasetsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.parse(req.query);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const result = await listDatasets({ ...parsed, ownerId });
    return sendSuccess(res, result.items, 200, {
      total: result.total,
      limit: result.limit,
      offset: result.offset,
      page: result.page,
      totalPages: result.totalPages,
    });
  })
);

datasetsRouter.post(
  '/upload',
  requireRole('admin', 'analyst'),
  datasetUploadMiddleware.single('file'),
  asyncHandler(handleDatasetUpload)
);

datasetsRouter.post(
  '/',
  requireRole('admin', 'analyst'),
  datasetUploadMiddleware.single('file'),
  asyncHandler(handleDatasetUpload)
);

datasetsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getDatasetById(id, ownerId);
    return sendSuccess(res, dataset, 200);
  })
);

datasetsRouter.get(
  '/:id/preview',
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const queryParams = previewQuerySchema.parse(req.query);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const preview = await getDatasetPreview(id, ownerId, queryParams);
    return sendSuccess(res, preview, 200);
  })
);

datasetsRouter.post(
  '/:id/reprofile',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const updated = await reprofileDataset(id, ownerId);
    return sendSuccess(res, updated, 200);
  })
);

datasetsRouter.delete(
  '/:id',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    await deleteDataset(id, ownerId);
    return sendSuccess(res, { id, deleted: true }, 200);
  })
);
