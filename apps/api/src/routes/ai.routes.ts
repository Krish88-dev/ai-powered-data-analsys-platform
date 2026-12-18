import { Router } from 'express';
import { z } from 'zod';
import { workspaceAuthMiddleware } from '../middlewares/workspaceAuth.js';
import {
  callFastApiAi,
  streamFastApiChat,
  type AiChatPayload,
} from '../services/aiProxy.service.js';
import {
  createOrVerifyConversation,
  getConversationDetail,
  getRecentHistoryTurns,
  listConversationHistory,
  saveAssistantMessage,
  saveUserMessage,
} from '../services/conversation.service.js';
import { getAuthorizedDatasetFile } from '../services/dataset.service.js';
import { recordTelemetryEvent } from '../services/telemetry.service.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const aiRouter = Router();

aiRouter.use(workspaceAuthMiddleware);

const chatBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  question: z.string().trim().min(1, 'Question is required').max(2000),
  conversationId: z.string().uuid('Invalid conversationId UUID').optional(),
  stream: z.boolean().optional().default(false),
});

const analyzeBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  operations: z.array(z.string()).optional(),
  question: z.string().trim().max(2000).optional(),
  includeInsights: z.boolean().optional().default(false),
});

const generateSqlBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  question: z.string().trim().min(1, 'Question is required').max(2000),
  conversationId: z.string().uuid().optional(),
});

const insightsBodySchema = z.object({
  datasetId: z.string().uuid('Invalid datasetId UUID'),
  question: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .default('Identify key findings, trends, anomalies, and business recommendations.'),
});

const historyQuerySchema = z.object({
  datasetId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid conversation ID format'),
});

aiRouter.post(
  '/chat',
  asyncHandler(async (req, res) => {
    const body = chatBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';

    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);
    const conversation = await createOrVerifyConversation(
      ownerId,
      dataset.id,
      body.question,
      body.conversationId
    );
    const historyTurns = await getRecentHistoryTurns(conversation.id, 6);
    await saveUserMessage(conversation.id, body.question);

    const fields = {
      question: body.question,
      dataset_name: dataset.name,
      history: JSON.stringify(historyTurns),
    };

    const start = performance.now();
    const persistAssistant = async (aiResult: AiChatPayload) => {
      const elapsedMs = Math.round((performance.now() - start) * 100) / 100;
      const execTime =
        typeof aiResult.execution?.execution_time_ms === 'number'
          ? aiResult.execution.execution_time_ms
          : undefined;

      void recordTelemetryEvent({
        ownerId,
        eventType: 'ai_workflow',
        endpoint: 'POST /api/ai/chat',
        statusCode: 200,
        latencyMs: elapsedMs,
        agentExecutionMs: elapsedMs,
        queryExecutionMs: execTime,
      });

      return saveAssistantMessage(conversation.id, {
        content: aiResult.answer,
        generated_sql: aiResult.generated_sql ?? null,
        analysis_result: {
          execution: aiResult.execution ?? null,
          python_analysis: aiResult.python_analysis ?? {},
          sql_validation: aiResult.sql_validation ?? null,
        },
        chart_config: aiResult.chart_config ?? null,
        insights: aiResult.insights ?? null,
        workflow_trace: aiResult.workflow_trace ?? [],
      });
    };

    if (body.stream) {
      await streamFastApiChat(
        res,
        dataset.filePath,
        dataset.originalFilename,
        dataset.mimeType,
        fields,
        conversation.id,
        async (donePayload) => {
          await persistAssistant(donePayload);
        }
      );
      return;
    }

    const aiResult = await callFastApiAi<AiChatPayload>(
      '/api/v1/ai/chat',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      { ...fields, stream: 'false' }
    );

    const savedMessage = await persistAssistant(aiResult);
    return sendSuccess(
      res,
      {
        conversationId: conversation.id,
        messageId: savedMessage.id,
        ...aiResult,
      },
      200
    );
  })
);

aiRouter.post(
  '/analyze',
  asyncHandler(async (req, res) => {
    const body = analyzeBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const fields: Record<string, string> = {
      include_insights: String(body.includeInsights),
    };
    if (body.operations && body.operations.length > 0) {
      fields.operations = JSON.stringify(body.operations);
    }
    if (body.question) {
      fields.question = body.question;
    }

    const start = performance.now();
    const result = await callFastApiAi(
      '/api/v1/ai/analyze',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      fields
    );
    void recordTelemetryEvent({
      ownerId,
      eventType: 'ai_workflow',
      endpoint: 'POST /api/ai/analyze',
      statusCode: 200,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    });
    return sendSuccess(res, result, 200);
  })
);

aiRouter.post(
  '/generate-sql',
  asyncHandler(async (req, res) => {
    const start = performance.now();
    const body = generateSqlBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const historyTurns = body.conversationId
      ? await getRecentHistoryTurns(body.conversationId, 6)
      : [];

    const result = await callFastApiAi(
      '/api/v1/ai/generate-sql',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      {
        question: body.question,
        dataset_name: dataset.name,
        history: JSON.stringify(historyTurns),
      }
    );
    void recordTelemetryEvent({
      ownerId,
      eventType: 'ai_workflow',
      endpoint: 'POST /api/ai/generate-sql',
      statusCode: 200,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    });
    return sendSuccess(res, result, 200);
  })
);

aiRouter.post(
  '/insights',
  asyncHandler(async (req, res) => {
    const start = performance.now();
    const body = insightsBodySchema.parse(req.body);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const dataset = await getAuthorizedDatasetFile(body.datasetId, ownerId);

    const result = await callFastApiAi(
      '/api/v1/ai/insights',
      dataset.filePath,
      dataset.originalFilename,
      dataset.mimeType,
      { question: body.question }
    );
    void recordTelemetryEvent({
      ownerId,
      eventType: 'ai_workflow',
      endpoint: 'POST /api/ai/insights',
      statusCode: 200,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
    });
    return sendSuccess(res, result, 200);
  })
);

aiRouter.get(
  '/history',
  asyncHandler(async (req, res) => {
    const { datasetId, limit } = historyQuerySchema.parse(req.query);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const history = await listConversationHistory(ownerId, datasetId, limit);
    return sendSuccess(res, history, 200, { total: history.length });
  })
);

aiRouter.get(
  '/conversations/:id',
  asyncHandler(async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const ownerId = (res.locals.ownerId as string) || 'default-workspace';
    const detail = await getConversationDetail(id, ownerId);
    return sendSuccess(res, detail, 200);
  })
);

