import fs from 'node:fs/promises';
import { env } from '../config/env.js';
import { AppError, ServiceUnavailableError } from '../utils/AppError.js';

export interface AiColumnProfile {
  name: string;
  semantic_type: 'numerical' | 'categorical' | 'datetime' | 'boolean';
  raw_dtype: string;
  non_null_count: number;
  missing_count: number;
  missing_pct: number;
  unique_count: number;
  numerical_stats?: {
    min: number | null;
    max: number | null;
    mean: number | null;
    median: number | null;
    std: number | null;
    q25: number | null;
    q75: number | null;
  } | null;
  top_values: Array<{ value: string; count: number }>;
}

export interface AiDatasetStatistics {
  total_records: number;
  total_columns: number;
  missing_values: number;
  duplicate_records: number;
  numerical_columns: number;
  categorical_columns: number;
  datetime_columns: number;
  boolean_columns: number;
}

export interface AiDatasetProfileResponse {
  file_format: string;
  statistics: AiDatasetStatistics;
  columns: AiColumnProfile[];
  preview_rows: Array<Record<string, unknown>>;
}

export interface AiDatasetPreviewResponse {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  total_rows: number;
  filtered_rows: number;
  page: number;
  page_size: number;
  total_pages: number;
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

async function postFileToAiService<T>(
  endpoint: string,
  filePath: string,
  originalFilename: string,
  mimeType: string | null | undefined,
  fields: Record<string, string>
): Promise<T> {
  const fileBuffer = await fs.readFile(filePath);
  const formData = new FormData();
  const blob = new Blob([fileBuffer], {
    type: mimeType || 'application/octet-stream',
  });
  formData.append('file', blob, originalFilename);

  for (const [key, value] of Object.entries(fields)) {
    formData.append(key, value);
  }

  let response: Response;
  try {
    response = await fetch(`${env.aiServiceUrl}${endpoint}`, {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    const isTimeout = (err as Error).name === 'TimeoutError';
    throw new ServiceUnavailableError(
      isTimeout
        ? 'Python AI service timed out while processing the dataset.'
        : 'Python AI service is unavailable. Ensure the FastAPI service is running.'
    );
  }

  let body: FastApiEnvelope<T>;
  try {
    body = (await response.json()) as FastApiEnvelope<T>;
  } catch {
    throw new ServiceUnavailableError(
      `Python AI service returned an invalid response (HTTP ${response.status}).`
    );
  }

  if (!response.ok || !body.success || !body.data) {
    throw new AppError(
      body.error?.message || 'Dataset processing failed in Python AI service.',
      response.status >= 400 && response.status < 500 ? response.status : 502,
      body.error?.code || 'AI_PROCESSING_ERROR',
      body.error?.details
    );
  }

  return body.data;
}

export async function profileDatasetWithAiService(
  filePath: string,
  originalFilename: string,
  mimeType?: string | null,
  previewLimit = 10
): Promise<AiDatasetProfileResponse> {
  return postFileToAiService<AiDatasetProfileResponse>(
    '/api/v1/datasets/profile',
    filePath,
    originalFilename,
    mimeType,
    { preview_limit: String(previewLimit) }
  );
}

export async function previewDatasetWithAiService(
  filePath: string,
  originalFilename: string,
  mimeType: string | null | undefined,
  options: { page: number; pageSize: number; search?: string }
): Promise<AiDatasetPreviewResponse> {
  const fields: Record<string, string> = {
    page: String(options.page),
    page_size: String(options.pageSize),
  };
  if (options.search && options.search.trim()) {
    fields.search = options.search.trim();
  }

  return postFileToAiService<AiDatasetPreviewResponse>(
    '/api/v1/datasets/preview',
    filePath,
    originalFilename,
    mimeType,
    fields
  );
}

