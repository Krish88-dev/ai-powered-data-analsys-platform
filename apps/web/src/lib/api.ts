import type {
  AiAnalyzeResult,
  AiCapabilities,
  AiChartConfig,
  AiChatResult,
  AiConversationDetail,
  AiConversationSummary,
  AiInsights,
  AiServiceHealth,
  AnomalyAlgorithm,
  AnomalyDetectionResult,
  ApiErrorEnvelope,
  ApiSuccessEnvelope,
  AuthSessionResponse,
  AuthUser,
  CustomDashboardRecord,
  DashboardWidget,
  DatasetPreviewData,
  DatasetRecord,
  EvaluationBenchmark,
  ForecastAlgorithm,
  MonitoringMetricsResult,
  MultiAgentResult,
  OverviewMetrics,
  PredictiveAnalyticsResult,
  ReportRecord,
  SqlExecutionResult,
  SqlValidationResult,
  SystemHealthReport,
  WorkflowStageTrace,
} from '../types/api';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ||
  'http://localhost:4000/api/v1';

export const API_ROOT_URL = API_BASE_URL.replace(/\/v1$/, '');

export const AI_SERVICE_URL =
  (import.meta.env.VITE_AI_SERVICE_URL as string | undefined)?.replace(/\/$/, '') ||
  'http://localhost:8000/api/v1';

const AUTH_STORAGE_KEY = 'datalens-auth-session';
export const AUTH_UPDATED_EVENT = 'datalens:auth-updated';

interface StoredAuthShape {
  user?: AuthUser;
  accessToken?: string;
  refreshToken?: string;
}

function readStoredAuth(): StoredAuthShape | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAuthShape;
  } catch {
    return null;
  }
}

function notifyAuthUpdated(session: AuthSessionResponse | null): void {
  try {
    if (!session) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      localStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({
          user: session.user,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
        })
      );
    }
    window.dispatchEvent(new CustomEvent(AUTH_UPDATED_EVENT, { detail: session }));
  } catch {
    // ignore storage errors
  }
}

let refreshInFlight: Promise<string | null> | null = null;

async function refreshSessionSingleFlight(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const refreshToken = readStoredAuth()?.refreshToken;
    if (!refreshToken) {
      notifyAuthUpdated(null);
      return null;
    }

    try {
      const res = await fetch(`${API_ROOT_URL}/auth/refresh`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
      });
      const json = (await res.json()) as ApiSuccessEnvelope<AuthSessionResponse> | ApiErrorEnvelope;
      if (res.ok && json.success && json.data?.accessToken) {
        notifyAuthUpdated(json.data);
        return json.data.accessToken;
      }
    } catch {
      // fall through to clearing invalid session
    }

    notifyAuthUpdated(null);
    return null;
  })();

  try {
    return await refreshInFlight;
  } finally {
    refreshInFlight = null;
  }
}

export function getStoredAccessToken(): string | null {
  return readStoredAuth()?.accessToken || null;
}

function isAuthEndpoint(url: string): boolean {
  return (
    url.includes('/auth/login') ||
    url.includes('/auth/register') ||
    url.includes('/auth/refresh')
  );
}

async function fetchWithAuth(url: string, options?: RequestInit): Promise<Response> {
  const token = getStoredAccessToken();
  const buildHeaders = (bearer: string | null): Headers => {
    const h = new Headers(options?.headers);
    if (!h.has('Accept')) h.set('Accept', 'application/json');
    if (bearer) {
      h.set('Authorization', `Bearer ${bearer}`);
    } else {
      h.delete('Authorization');
    }
    return h;
  };

  let response = await fetch(url, { ...options, headers: buildHeaders(token) });
  if (response.status === 401 && token && !isAuthEndpoint(url)) {
    const refreshedToken = await refreshSessionSingleFlight();
    response = await fetch(url, { ...options, headers: buildHeaders(refreshedToken) });
  }
  return response;
}

export class ApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 0, code = 'NETWORK_ERROR', details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<ApiSuccessEnvelope<T>> {
  let response: Response;
  try {
    response = await fetchWithAuth(url, options);
  } catch {
    throw new ApiClientError(
      'Unable to reach the server. Verify the service is running and CORS is configured.',
      0,
      'NETWORK_ERROR'
    );
  }

  let body: ApiSuccessEnvelope<T> | ApiErrorEnvelope;
  try {
    body = (await response.json()) as ApiSuccessEnvelope<T> | ApiErrorEnvelope;
  } catch {
    throw new ApiClientError(
      `Unexpected non-JSON response (HTTP ${response.status}).`,
      response.status,
      'INVALID_RESPONSE'
    );
  }

  if (!response.ok || !body.success) {
    const errPayload = !body.success ? body.error : undefined;
    throw new ApiClientError(
      errPayload?.message || `Request failed with status ${response.status}`,
      response.status,
      errPayload?.code || 'API_ERROR',
      errPayload?.details
    );
  }

  return body;
}

function sendDatasetUploadXhr(
  formData: FormData,
  bearerToken: string | null,
  onProgress?: (percent: number) => void
): Promise<{ status: number; responseText: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_ROOT_URL}/datasets/upload`);
    xhr.setRequestHeader('Accept', 'application/json');
    if (bearerToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${bearerToken}`);
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      resolve({ status: xhr.status, responseText: xhr.responseText });
    };

    xhr.onerror = () => {
      reject(
        new ApiClientError(
          'Network error while uploading dataset. Ensure Express API is running.',
          0,
          'NETWORK_ERROR'
        )
      );
    };

    xhr.send(formData);
  });
}

export async function uploadDatasetWithProgress(
  formData: FormData,
  onProgress?: (percent: number) => void
): Promise<ApiSuccessEnvelope<DatasetRecord>> {
  let token = getStoredAccessToken();
  let result = await sendDatasetUploadXhr(formData, token, onProgress);

  if (result.status === 401 && token) {
    token = await refreshSessionSingleFlight();
    result = await sendDatasetUploadXhr(formData, token, onProgress);
  }

  let body: ApiSuccessEnvelope<DatasetRecord> | ApiErrorEnvelope;
  try {
    body = JSON.parse(result.responseText) as
      | ApiSuccessEnvelope<DatasetRecord>
      | ApiErrorEnvelope;
  } catch {
    throw new ApiClientError(
      `Unexpected non-JSON response (HTTP ${result.status}).`,
      result.status,
      'INVALID_RESPONSE'
    );
  }

  if (result.status < 200 || result.status >= 300 || !body.success) {
    const errPayload = !body.success ? body.error : undefined;
    throw new ApiClientError(
      errPayload?.message || `Upload failed with status ${result.status}`,
      result.status,
      errPayload?.code || 'UPLOAD_ERROR',
      errPayload?.details
    );
  }

  return body;
}

export const apiClient = {
  getSystemHealth: () => request<SystemHealthReport>(`${API_BASE_URL}/health`),

  getOverviewMetrics: () => request<OverviewMetrics>(`${API_BASE_URL}/analytics/overview`),

  // Auth
  register: (payload: { email: string; fullName: string; password: string }) =>
    request<AuthSessionResponse>(`${API_ROOT_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<AuthSessionResponse>(`${API_ROOT_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  refreshAuth: (refreshToken: string) =>
    request<AuthSessionResponse>(`${API_ROOT_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }),

  logout: (refreshToken?: string) =>
    request<{ loggedOut: boolean }>(`${API_ROOT_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    }),

  getMe: () => request<AuthUser>(`${API_ROOT_URL}/auth/me`),

  // Datasets
  listDatasets: (params?: {
    search?: string;
    status?: string;
    page?: number;
    limit?: number;
    offset?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.search) query.set('search', params.search);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.offset !== undefined) query.set('offset', String(params.offset));
    const qs = query.toString();
    return request<DatasetRecord[]>(`${API_ROOT_URL}/datasets${qs ? `?${qs}` : ''}`);
  },

  getDataset: (id: string) => request<DatasetRecord>(`${API_ROOT_URL}/datasets/${id}`),

  getDatasetPreview: (
    id: string,
    params?: { page?: number; limit?: number; search?: string }
  ) => {
    const query = new URLSearchParams();
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    return request<DatasetPreviewData>(
      `${API_ROOT_URL}/datasets/${id}/preview${qs ? `?${qs}` : ''}`
    );
  },

  uploadDataset: (formData: FormData, onProgress?: (percent: number) => void) =>
    uploadDatasetWithProgress(formData, onProgress),

  reprofileDataset: (id: string) =>
    request<DatasetRecord>(`${API_ROOT_URL}/datasets/${id}/reprofile`, {
      method: 'POST',
    }),

  deleteDataset: (id: string) =>
    request<{ id: string; deleted: boolean }>(`${API_ROOT_URL}/datasets/${id}`, {
      method: 'DELETE',
    }),

  // Reports & PDF
  listReports: () => request<ReportRecord[]>(`${API_ROOT_URL}/reports`),

  generatePdfReport: (payload: {
    datasetId: string;
    title?: string;
    targetColumn?: string;
  }) =>
    request<ReportRecord>(`${API_ROOT_URL}/reports/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteReport: (id: string) =>
    request<{ id: string; deleted: boolean }>(`${API_ROOT_URL}/reports/${id}`, {
      method: 'DELETE',
    }),

  downloadReportPdf: async (id: string, filename = 'datalens-report.pdf') => {
    const res = await fetchWithAuth(`${API_ROOT_URL}/reports/${id}/download`);
    if (!res.ok) {
      throw new ApiClientError('Failed to download PDF report.', res.status, 'DOWNLOAD_ERROR');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  },

  // Dashboards
  listDashboards: () => request<CustomDashboardRecord[]>(`${API_ROOT_URL}/dashboards`),

  createDashboard: (payload: {
    name: string;
    description?: string;
    layout: DashboardWidget[];
  }) =>
    request<CustomDashboardRecord>(`${API_ROOT_URL}/dashboards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateDashboard: (
    id: string,
    payload: { name?: string; description?: string; layout?: DashboardWidget[] }
  ) =>
    request<CustomDashboardRecord>(`${API_ROOT_URL}/dashboards/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deleteDashboard: (id: string) =>
    request<{ id: string; deleted: boolean }>(`${API_ROOT_URL}/dashboards/${id}`, {
      method: 'DELETE',
    }),

  // ML & Multi-Agent
  runAnomalyDetection: (payload: {
    datasetId: string;
    algorithm: AnomalyAlgorithm;
    contamination?: number;
    zThreshold?: number;
  }) =>
    request<AnomalyDetectionResult>(`${API_ROOT_URL}/ml/anomalies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  runPredictiveForecast: (payload: {
    datasetId: string;
    targetColumn: string;
    algorithm: ForecastAlgorithm;
    dateColumn?: string;
    horizon?: number;
  }) =>
    request<PredictiveAnalyticsResult>(`${API_ROOT_URL}/ml/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  runMultiAgent: (payload: {
    datasetId: string;
    task: string;
    targetColumn?: string;
    anomalyAlgorithm?: AnomalyAlgorithm;
    forecastAlgorithm?: ForecastAlgorithm;
    requireApproval?: boolean;
    approved?: boolean;
  }) =>
    request<MultiAgentResult>(`${API_ROOT_URL}/multi-agent/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Monitoring & Evaluation
  getMonitoringMetrics: () =>
    request<MonitoringMetricsResult>(`${API_ROOT_URL}/monitoring/metrics`),

  getEvaluationBenchmarks: () =>
    request<{ benchmarks: EvaluationBenchmark[] }>(`${API_ROOT_URL}/monitoring/evaluation`),

  // AI Endpoints
  getAiHealth: () => request<AiServiceHealth>(`${AI_SERVICE_URL}/health`),

  getAiCapabilities: () => request<AiCapabilities>(`${AI_SERVICE_URL}/capabilities`),

  runAiAnalyze: (datasetId: string, operations?: string[]) =>
    request<AiAnalyzeResult>(`${API_ROOT_URL}/ai/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ datasetId, operations }),
    }),

  getAiHistory: (datasetId?: string) => {
    const qs = datasetId ? `?datasetId=${encodeURIComponent(datasetId)}` : '';
    return request<AiConversationSummary[]>(`${API_ROOT_URL}/ai/history${qs}`);
  },

  getAiConversation: (id: string) =>
    request<AiConversationDetail>(`${API_ROOT_URL}/ai/conversations/${id}`),
};

export interface AiStreamHandlers {
  onConversation?: (conversationId: string) => void;
  onStage?: (trace: WorkflowStageTrace) => void;
  onSql?: (payload: { generated_sql: string; validation: SqlValidationResult }) => void;
  onExecution?: (payload: {
    execution: SqlExecutionResult;
    python_analysis: Record<string, unknown>;
  }) => void;
  onChart?: (chart: AiChartConfig) => void;
  onInsights?: (insights: AiInsights) => void;
  onDelta?: (text: string) => void;
  onDone?: (result: AiChatResult) => void;
  onError?: (err: { code: string; message: string }) => void;
}

export async function streamAiChat(
  payload: { datasetId: string; question: string; conversationId?: string },
  handlers: AiStreamHandlers
): Promise<void> {
  let response: Response;
  try {
    response = await fetchWithAuth(`${API_ROOT_URL}/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ ...payload, stream: true }),
    });
  } catch {
    throw new ApiClientError(
      'Unable to reach the Express API for AI analysis.',
      0,
      'NETWORK_ERROR'
    );
  }

  if (!response.ok || !response.body) {
    let errMsg = `AI request failed with status ${response.status}`;
    let errCode = 'AI_REQUEST_ERROR';
    try {
      const errJson = (await response.json()) as ApiErrorEnvelope;
      errMsg = errJson.error?.message || errMsg;
      errCode = errJson.error?.code || errCode;
    } catch {
      // ignore
    }
    throw new ApiClientError(errMsg, response.status, errCode);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      if (!block.trim()) continue;
      let eventName = 'message';
      let dataStr = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataStr += line.slice(5).trim();
        }
      }

      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr) as Record<string, unknown>;
        if (eventName === 'conversation' && typeof parsed.conversationId === 'string') {
          handlers.onConversation?.(parsed.conversationId);
        } else if (eventName === 'stage') {
          handlers.onStage?.(parsed as unknown as WorkflowStageTrace);
        } else if (eventName === 'sql') {
          handlers.onSql?.(
            parsed as unknown as { generated_sql: string; validation: SqlValidationResult }
          );
        } else if (eventName === 'execution') {
          handlers.onExecution?.(
            parsed as unknown as {
              execution: SqlExecutionResult;
              python_analysis: Record<string, unknown>;
            }
          );
        } else if (eventName === 'chart') {
          handlers.onChart?.(parsed as unknown as AiChartConfig);
        } else if (eventName === 'insights') {
          handlers.onInsights?.(parsed as unknown as AiInsights);
        } else if (eventName === 'delta' && typeof parsed.text === 'string') {
          handlers.onDelta?.(parsed.text);
        } else if (eventName === 'done') {
          handlers.onDone?.(parsed as unknown as AiChatResult);
        } else if (eventName === 'error') {
          handlers.onError?.(parsed as unknown as { code: string; message: string });
        }
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
