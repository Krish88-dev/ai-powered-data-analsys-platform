import { Router } from 'express';
import { z } from 'zod';
import { requireRole, workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import { callFastApiAi } from '../services/aiProxy.service.js';
import { getAuthorizedDatasetFile } from '../services/dataset.service.js';
import { recordTelemetryEvent } from '../services/telemetry.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const mlRouter = Router();

mlRouter.use(workspaceAuthMiddleware);

const anomalyBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  algorithm: z.enum(['isolation_forest', 'lof', 'zscore']).default('isolation_forest'),
  contamination: z.coerce.number().min(0.01).max(0.45).default(0.05),
  zThreshold: z.coerce.number().min(1.5).max(6.0).default(3.0),
  featureColumns: z.array(z.string()).optional(),
});

const predictBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  targetColumn: z.string().trim().min(1, 'targetColumn is required'),
  algorithm: z.enum(['linear_regression', 'random_forest', 'arima']).default('random_forest'),
  featureColumns: z.array(z.string()).optional(),
  dateColumn: z.string().optional(),
  horizon: z.coerce.number().int().min(1).max(60).default(10),
  testRatio: z.coerce.number().min(0.1).max(0.4).default(0.2),
});

const multiAgentBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  task: z.string().trim().min(2).max(2000),
  targetColumn: z.string().optional(),
  anomalyAlgorithm: z.enum(['isolation_forest', 'lof', 'zscore']).default('isolation_forest'),
  forecastAlgorithm: z.enum(['linear_regression', 'random_forest', 'arima']).default('random_forest'),
  requireApproval: z.boolean().default(false),
  approved: z.boolean().default(false),
});

mlRouter.post(
  '/ml/anomalies',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const body = anomalyBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const fields: Record<string, string> = {
      algorithm: body.algorithm,
      contamination: String(body.contamination),
      z_threshold: String(body.zThreshold),
    };
    if (body.featureColumns && body.featureColumns.length > 0) {
      fields.feature_columns = JSON.stringify(body.featureColumns);
    }

    const start = performance.now();
    const result = await callFastApiAi<{ algorithm: string; anomaly_count: number }>(
      '/api/v1/ml/anomalies',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      fields
    );
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;

    void recordTelemetryEvent({
      ownerId,
      eventType: 'ml_task',
      endpoint: 'POST /api/ml/anomalies',
      statusCode: 200,
      latencyMs,
      modelMetrics: {
        algorithm: result.algorithm,
        anomalyCount: result.anomaly_count,
      },
    });

    return sendSuccess(res, result, 200);
  })
);

mlRouter.post(
  '/ml/predict',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const body = predictBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const fields: Record<string, string> = {
      target_column: body.targetColumn,
      algorithm: body.algorithm,
      horizon: String(body.horizon),
      test_ratio: String(body.testRatio),
    };
    if (body.featureColumns && body.featureColumns.length > 0) {
      fields.feature_columns = JSON.stringify(body.featureColumns);
    }
    if (body.dateColumn) {
      fields.date_column = body.dateColumn;
    }

    const start = performance.now();
    const result = await callFastApiAi<{
      algorithm: string;
      target_column: string;
      metrics: Record<string, unknown>;
    }>(
      '/api/v1/ml/predict',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      fields
    );
    const latencyMs = Math.round((performance.now() - start) * 100) / 100;

    void recordTelemetryEvent({
      ownerId,
      eventType: 'ml_task',
      endpoint: 'POST /api/ml/predict',
      statusCode: 200,
      latencyMs,
      modelMetrics: {
        algorithm: result.algorithm,
        target: result.target_column,
        ...result.metrics,
      },
    });

    return sendSuccess(res, result, 200);
  })
);

mlRouter.post(
  '/multi-agent/run',
  requireRole('admin', 'analyst'),
  asyncHandler(async (req, res) => {
    const body = multiAgentBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const fields: Record<string, string> = {
      task: body.task,
      dataset_name: dataset.name,
      anomaly_algorithm: body.anomalyAlgorithm,
      forecast_algorithm: body.forecastAlgorithm,
      require_approval: String(body.requireApproval),
      approved: String(body.approved),
    };
    if (body.targetColumn) {
      fields.target_column = body.targetColumn;
    }

    const start = performance.now();
    const result = await callFastApiAi<{
      total_tokens_estimated?: number;
      route_taken?: string[];
      errors_recovered?: string[];
    }>(
      '/api/v1/multi-agent/run',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      fields
    );
    const agentMs = Math.round((performance.now() - start) * 100) / 100;

    void recordTelemetryEvent({
      ownerId,
      eventType: 'ai_workflow',
      endpoint: 'POST /api/multi-agent/run',
      statusCode: 200,
      latencyMs: agentMs,
      agentExecutionMs: agentMs,
      llmTokensUsed: result.total_tokens_estimated ?? 0,
      modelMetrics: { route: result.route_taken },
    });

    return sendSuccess(res, result, 200);
  })
);

