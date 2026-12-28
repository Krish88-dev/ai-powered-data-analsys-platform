import fs from 'node:fs/promises';
import type { Response } from 'express';
import { env } from '../config/env.js';
import { AppError, ServiceUnavailableError } from '../utils/AppError.js';

export interface AiChatPayload {
  answer: string;
  generated_sql?: string | null;
  sql_validation?: Record<string, unknown> | null;
  execution?: Record<string, unknown> | null;
  python_analysis?: Record<string, unknown>;
  chart_config?: Record<string, unknown> | null;
  insights?: Record<string, unknown> | null;
  workflow_trace?: Array<Record<string, unknown>>;
}

interface FastApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export async function buildDatasetFormData(
  filePath: string,
  originalFilename: string,
  mimeType: string | null | undefined,
  fields: Record<string, string>
): Promise<FormData> {
  const fileBuffer = await fs.readFile(filePath);
  const formData = new FormData();
  const blob = new Blob([fileBuffer], { type: mimeType || 'application/octet-stream' });
  formData.append('file', blob, originalFilename);
  for (const [key, value] of Object.entries(fields)) {
    formData.append(key, value);
  }
  return formData;
}

export async function callFastApiAi<T>(
  endpoint: string,
  filePath: string,
  originalFilename: string,
  mimeType: string | null | undefined,
  fields: Record<string, string>,
  timeoutMs = 45_000
): Promise<T> {
  const formData = await buildDatasetFormData(filePath, originalFilename, mimeType, fields);

  let response: ResponseLike;
  try {
    response = await fetch(`${env.aiServiceUrl}${endpoint}`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const isTimeout = (err as Error).name === 'TimeoutError';
    throw new ServiceUnavailableError(
      isTimeout
        ? 'Python AI service timed out while processing the dataset.'
        : 'FastAPI AI service is unreachable.'
    );
  }

  let body: FastApiEnvelope<T>;
  try {
    body = (await response.json()) as FastApiEnvelope<T>;
  } catch {
    throw new ServiceUnavailableError(
      `FastAPI AI service returned an invalid response (HTTP ${response.status}).`
    );
  }

  if (!response.ok || !body.success || !body.data) {
    throw new AppError(
      body.error?.message || 'AI request failed.',
      response.status >= 400 ? response.status : 502,
      body.error?.code || 'AI_ENGINE_ERROR',
      body.error?.details
    );
  }

  return body.data;
}

type ResponseLike = globalThis.Response;

export async function streamFastApiChat(
  res: Response,
  filePath: string,
  originalFilename: string,
  mimeType: string | null | undefined,
  fields: Record<string, string>,
  conversationId: string,
  onCompleted: (donePayload: AiChatPayload) => Promise<void>
): Promise<void> {
  const formData = await buildDatasetFormData(filePath, originalFilename, mimeType, {
    ...fields,
    stream: 'true',
  });

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(`${env.aiServiceUrl}/api/v1/ai/chat`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new ServiceUnavailableError('Unable to reach FastAPI AI service for streaming.');
  }

  if (!upstream.ok || !upstream.body) {
    let errorMessage = 'AI streaming failed.';
    let errorCode = 'AI_STREAM_ERROR';
    try {
      const errJson = (await upstream.json()) as FastApiEnvelope<unknown>;
      errorMessage = errJson.error?.message || errorMessage;
      errorCode = errJson.error?.code || errorCode;
    } catch {
      // ignore non-JSON
    }
    throw new AppError(errorMessage, upstream.status || 502, errorCode);
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Send conversation metadata immediately
  res.write(`event: conversation\ndata: ${JSON.stringify({ conversationId })}\n\n`);

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunkText = decoder.decode(value, { stream: true });
      buffer += chunkText;

      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';

      for (const block of blocks) {
        if (!block.trim()) continue;
        const lines = block.split('\n');
        let eventName = 'message';
        let dataLine = '';
        for (const line of lines) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLine += line.slice(5).trim();
          }
        }

        if (eventName === 'done' && dataLine) {
          try {
            const parsed = JSON.parse(dataLine) as AiChatPayload;
            await onCompleted(parsed);
            res.write(
              `event: done\ndata: ${JSON.stringify({ ...parsed, conversationId })}\n\n`
            );
            continue;
          } catch {
            // fallback to raw block
          }
        }

        res.write(`${block}\n\n`);
      }
    }
  } finally {
    reader.releaseLock();
    res.end();
  }
}

