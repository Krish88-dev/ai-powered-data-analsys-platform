from typing import Any, Literal
from pydantic import BaseModel, Field

from app.schemas.ai import AiInsights, ChartConfig, SqlExecutionResult


AnomalyAlgorithm = Literal["isolation_forest", "lof", "zscore"]
ForecastAlgorithm = Literal["linear_regression", "random_forest", "arima"]


class FlaggedRecord(BaseModel):
    row_index: int
    anomaly_score: float
    affected_columns: list[str]
    explanation: str
    record: dict[str, Any]


class AnomalyDetectionData(BaseModel):
    algorithm: AnomalyAlgorithm
    total_records: int
    anomaly_count: int
    anomaly_pct: float
    used_columns: list[str]
    flagged_records: list[FlaggedRecord]
    chart_config: ChartConfig | None = None
    summary: str


class RegressionMetrics(BaseModel):
    mae: float
    rmse: float
    r2: float | None = None


class PredictionPoint(BaseModel):
    step: int
    label: str
    actual: float | None = None
    predicted: float
    lower_ci: float | None = None
    upper_ci: float | None = None
    split: Literal["test", "forecast"]


class FeatureImportanceItem(BaseModel):
    feature: str
    importance: float


class PredictiveAnalyticsData(BaseModel):
    algorithm: ForecastAlgorithm
    target_column: str
    used_features: list[str]
    train_size: int
    test_size: int
    horizon: int
    metrics: RegressionMetrics
    test_predictions: list[PredictionPoint]
    future_forecast: list[PredictionPoint]
    feature_importances: list[FeatureImportanceItem] = Field(default_factory=list)
    chart_config: ChartConfig | None = None
    methodology_note: str


class AgentExecutionTrace(BaseModel):
    agent: str
    status: Literal["completed", "skipped", "failed", "awaiting_approval"]
    duration_ms: float
    summary: str
    tokens_estimated: int = 0


class MultiAgentRunData(BaseModel):
    answer: str
    route_taken: list[str]
    requires_approval: bool = False
    approval_prompt: str | None = None
    pending_action: str | None = None
    generated_sql: str | None = None
    execution: SqlExecutionResult | None = None
    python_analysis: dict[str, Any] = Field(default_factory=dict)
    anomaly_result: AnomalyDetectionData | None = None
    prediction_result: PredictiveAnalyticsData | None = None
    chart_config: ChartConfig | None = None
    insights: AiInsights | None = None
    report_summary: dict[str, Any] | None = None
    agent_trace: list[AgentExecutionTrace] = Field(default_factory=list)
    errors_recovered: list[str] = Field(default_factory=list)
    total_tokens_estimated: int = 0

