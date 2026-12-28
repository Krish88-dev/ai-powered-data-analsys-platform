import { callFastApiAi } from './aiProxy.service.js';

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

export async function profileDatasetWithAiService(
  filePath: string,
  originalFilename: string,
  mimeType?: string | null,
  previewLimit = 10
): Promise<AiDatasetProfileResponse> {
  return callFastApiAi<AiDatasetProfileResponse>(
    '/api/v1/datasets/profile',
    filePath,
    originalFilename,
    mimeType,
    { preview_limit: String(previewLimit) },
    30_000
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

  return callFastApiAi<AiDatasetPreviewResponse>(
    '/api/v1/datasets/preview',
    filePath,
    originalFilename,
    mimeType,
    fields,
    30_000
  );
}

