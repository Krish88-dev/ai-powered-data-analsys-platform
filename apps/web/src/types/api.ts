export interface ApiSuccessEnvelope<T> {
  success: true;
  data: T;
  meta?: {
    total?: number;
    limit?: number;
    offset?: number;
    page?: number;
    totalPages?: number;
    [key: string]: unknown;
  };
  requestId?: string;
  timestamp: string;
}

export interface ApiErrorEnvelope {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  requestId?: string;
  timestamp: string;
}

export interface SystemHealthReport {
  service: string;
  version: string;
  status: 'healthy' | 'degraded';
  environment: string;
  uptimeSeconds: number;
  dependencies: {
    database: {
      status: 'connected' | 'disconnected' | 'unconfigured';
      latencyMs?: number;
      message?: string;
    };
    aiService: {
      status: 'connected' | 'unreachable';
      latencyMs?: number;
      url: string;
      message?: string;
    };
  };
}

export interface DatasetColumn {
  name: string;
  inferredType: string;
}

export interface NumericalColumnStats {
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  q25: number | null;
  q75: number | null;
}

export interface ColumnProfile {
  name: string;
  semantic_type: 'numerical' | 'categorical' | 'datetime' | 'boolean';
  raw_dtype: string;
  non_null_count: number;
  missing_count: number;
  missing_pct: number;
  unique_count: number;
  numerical_stats?: NumericalColumnStats | null;
  top_values: Array<{ value: string; count: number }>;
}

export interface DatasetStatistics {
  total_records: number;
  total_columns: number;
  missing_values: number;
  duplicate_records: number;
  numerical_columns: number;
  categorical_columns: number;
  datetime_columns: number;
  boolean_columns: number;
}

export interface DatasetProfileSummary {
  statistics?: DatasetStatistics;
  columns?: ColumnProfile[];
}

export interface DatasetRecord {
  id: string;
  name: string;
  original_filename: string;
  file_format: string;
  mime_type: string | null;
  file_size_bytes: number;
  row_count: number | null;
  column_count: number | null;
  missing_values_count: number;
  duplicate_rows_count: number;
  numerical_columns_count: number;
  categorical_columns_count: number;
  columns_schema: DatasetColumn[];
  profile_summary: DatasetProfileSummary;
  status: 'uploaded' | 'validated' | 'queued' | 'archived' | 'error';
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface DatasetPreviewData {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  total_rows: number;
  filtered_rows: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface OverviewMetrics {
  totalDatasets: number;
  totalRowsProcessed: number;
  totalStorageBytes: number;
  totalReports: number;
  formatBreakdown: Array<{
    format: string;
    count: number;
  }>;
}

export interface ReportRecord {
  id: string;
  title: string;
  dataset_id: string | null;
  report_type: string;
  status: string;
  summary: string | null;
  metrics_snapshot: Record<string, unknown>;
  has_pdf?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AiServiceHealth {
  service: string;
  version: string;
  status: string;
  environment: string;
  python_version: string;
  phase: string;
}

export interface AiCapabilities {
  phase: string;
  ai_execution_enabled: boolean;
  llm_configured: boolean;
  llm_provider?: string;
  llm_model?: string;
  planned_modules: Array<{
    id: string;
    name: string;
    status: string;
  }>;
}

export type AiChartType = 'bar' | 'line' | 'area' | 'pie' | 'scatter' | 'kpi';

export interface AiChartSeries {
  dataKey: string;
  name: string;
  color: string;
}

export interface AiKpiMetric {
  label: string;
  value: unknown;
  unit?: string | null;
}

export interface AiChartConfig {
  chart_type: AiChartType;
  title: string;
  subtitle?: string | null;
  x_key?: string | null;
  series: AiChartSeries[];
  data: Array<Record<string, unknown>>;
  kpis: AiKpiMetric[];
}

export interface AiInsights {
  explanation: string;
  key_findings: string[];
  trends: string[];
  anomalies: string[];
  business_observations: string[];
  recommendations: string[];
}

export interface SqlValidationResult {
  is_valid: boolean;
  sanitized_sql?: string | null;
  reason?: string | null;
  referenced_tables: string[];
  applied_limit?: number | null;
}

export interface SqlExecutionResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  row_count: number;
  truncated: boolean;
  execution_time_ms: number;
}

export interface WorkflowStageTrace {
  stage: string;
  label: string;
  status: 'completed' | 'skipped' | 'failed';
  duration_ms: number;
  detail?: string | null;
}

export interface AiChatResult {
  conversationId?: string;
  messageId?: string;
  answer: string;
  generated_sql?: string | null;
  sql_validation?: SqlValidationResult | null;
  execution?: SqlExecutionResult | null;
  python_analysis?: Record<string, unknown>;
  chart_config?: AiChartConfig | null;
  insights?: AiInsights | null;
  workflow_trace: WorkflowStageTrace[];
}

export interface AiConversationSummary {
  id: string;
  dataset_id: string;
  dataset_name: string;
  title: string;
  message_count: number;
  last_message_preview: string | null;
  created_at: string;
  updated_at: string;
}

export interface AiMessageRecord {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant';
  content: string;
  generated_sql: string | null;
  analysis_result: {
    execution?: SqlExecutionResult | null;
    python_analysis?: Record<string, unknown>;
    sql_validation?: SqlValidationResult | null;
  };
  chart_config: AiChartConfig | null;
  insights: AiInsights | null;
  workflow_trace: WorkflowStageTrace[];
  status: string;
  created_at: string;
}

export interface AiConversationDetail {
  id: string;
  dataset_id: string;
  dataset_name: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: AiMessageRecord[];
}

export interface AiAnalyzeResult {
  statistics: Record<string, unknown>;
  python_analysis: Record<string, unknown>;
  chart_config?: AiChartConfig | null;
  insights?: AiInsights | null;
}

export type UserRole = 'admin' | 'analyst' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  full_name?: string;
  fullName?: string;
  role: UserRole;
  is_active?: boolean;
  created_at?: string;
}

export interface AuthSessionResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export type AnomalyAlgorithm = 'isolation_forest' | 'lof' | 'zscore';
export type ForecastAlgorithm = 'linear_regression' | 'random_forest' | 'arima';

export interface FlaggedRecord {
  row_index: number;
  anomaly_score: number;
  affected_columns: string[];
  explanation: string;
  record: Record<string, unknown>;
}

export interface AnomalyDetectionResult {
  algorithm: AnomalyAlgorithm;
  total_records: number;
  anomaly_count: number;
  anomaly_pct: number;
  used_columns: string[];
  flagged_records: FlaggedRecord[];
  chart_config?: AiChartConfig | null;
  summary: string;
}

export interface PredictionPoint {
  step: number;
  label: string;
  actual: number | null;
  predicted: number;
  lower_ci: number | null;
  upper_ci: number | null;
  split: 'test' | 'forecast';
}

export interface PredictiveAnalyticsResult {
  algorithm: ForecastAlgorithm;
  target_column: string;
  used_features: string[];
  train_size: number;
  test_size: number;
  horizon: number;
  metrics: {
    mae: number;
    rmse: number;
    r2: number | null;
  };
  test_predictions: PredictionPoint[];
  future_forecast: PredictionPoint[];
  feature_importances: Array<{ feature: string; importance: number }>;
  chart_config?: AiChartConfig | null;
  methodology_note: string;
}

export interface AgentExecutionTrace {
  agent: string;
  status: 'completed' | 'skipped' | 'failed' | 'awaiting_approval';
  duration_ms: number;
  summary: string;
  tokens_estimated: number;
}

export interface MultiAgentResult {
  answer: string;
  route_taken: string[];
  requires_approval: boolean;
  approval_prompt?: string | null;
  pending_action?: string | null;
  generated_sql?: string | null;
  execution?: SqlExecutionResult | null;
  python_analysis: Record<string, unknown>;
  anomaly_result?: AnomalyDetectionResult | null;
  prediction_result?: PredictiveAnalyticsResult | null;
  chart_config?: AiChartConfig | null;
  insights?: AiInsights | null;
  report_summary?: Record<string, unknown> | null;
  agent_trace: AgentExecutionTrace[];
  errors_recovered: string[];
  total_tokens_estimated: number;
}

export interface DashboardWidget {
  id: string;
  title: string;
  datasetId: string;
  widgetType: 'bar' | 'line' | 'area' | 'pie' | 'kpi';
  width: 'half' | 'full';
  config: Record<string, unknown>;
}

export interface CustomDashboardRecord {
  id: string;
  name: string;
  description: string | null;
  layout: DashboardWidget[];
  kpi_config: Array<Record<string, unknown>>;
  created_at: string;
  updated_at: string;
}

export interface MonitoringMetricsResult {
  api: {
    totalRequests: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    errorCount: number;
  };
  ai: {
    totalRequests: number;
    totalLlmTokens: number;
    avgAgentExecutionMs: number;
    avgQueryExecutionMs: number;
    failedWorkflows: number;
  };
  recentModelRuns: Array<{
    endpoint: string | null;
    model_metrics: Record<string, unknown>;
    latency_ms: number | null;
    created_at: string;
  }>;
  recentErrors: Array<{
    endpoint: string | null;
    status_code: number | null;
    error_code: string | null;
    created_at: string;
  }>;
}

export interface EvaluationBenchmark {
  suite: string;
  cases: number;
  coverage: string[];
}
