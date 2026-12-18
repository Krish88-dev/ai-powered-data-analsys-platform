from typing import Any, Literal
from pydantic import BaseModel, Field


ChartType = Literal["bar", "line", "area", "pie", "scatter", "kpi"]


class ConversationTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str
    generated_sql: str | None = None


class QuestionUnderstanding(BaseModel):
    is_valid: bool = True
    rejection_reason: str | None = None
    intent: Literal[
        "aggregation",
        "ranking",
        "comparison",
        "trend",
        "distribution",
        "correlation",
        "outlier",
        "missing_data",
        "general_sql",
        "invalid",
    ] = "general_sql"
    is_followup: bool = False
    referenced_columns: list[str] = Field(default_factory=list)
    needs_sql: bool = True
    needs_python_stats: bool = True
    normalized_question: str = ""


class AnalysisPlan(BaseModel):
    strategy: str = "sql_and_stats"
    sql_goal: str = ""
    python_operations: list[
        Literal[
            "summary",
            "aggregations",
            "trends",
            "category_comparison",
            "correlations",
            "distributions",
            "outliers",
            "missing_analysis",
        ]
    ] = Field(default_factory=lambda: ["summary"])
    target_columns: list[str] = Field(default_factory=list)
    preferred_chart: ChartType | None = None


class SqlValidationResult(BaseModel):
    is_valid: bool
    sanitized_sql: str | None = None
    reason: str | None = None
    referenced_tables: list[str] = Field(default_factory=list)
    applied_limit: int | None = None


class SqlExecutionResult(BaseModel):
    columns: list[str] = Field(default_factory=list)
    rows: list[dict[str, Any]] = Field(default_factory=list)
    row_count: int = 0
    truncated: bool = False
    execution_time_ms: float = 0.0


class ChartSeries(BaseModel):
    dataKey: str
    name: str
    color: str


class KpiMetric(BaseModel):
    label: str
    value: Any
    unit: str | None = None


class ChartConfig(BaseModel):
    chart_type: ChartType
    title: str
    subtitle: str | None = None
    x_key: str | None = None
    series: list[ChartSeries] = Field(default_factory=list)
    data: list[dict[str, Any]] = Field(default_factory=list)
    kpis: list[KpiMetric] = Field(default_factory=list)


class AiInsights(BaseModel):
    explanation: str
    key_findings: list[str] = Field(default_factory=list)
    trends: list[str] = Field(default_factory=list)
    anomalies: list[str] = Field(default_factory=list)
    business_observations: list[str] = Field(default_factory=list)
    recommendations: list[str] = Field(default_factory=list)


class WorkflowStageTrace(BaseModel):
    stage: str
    label: str
    status: Literal["completed", "skipped", "failed"]
    duration_ms: float = 0.0
    detail: str | None = None


class AiChatResponse(BaseModel):
    answer: str
    generated_sql: str | None = None
    sql_validation: SqlValidationResult | None = None
    execution: SqlExecutionResult | None = None
    python_analysis: dict[str, Any] = Field(default_factory=dict)
    chart_config: ChartConfig | None = None
    insights: AiInsights | None = None
    workflow_trace: list[WorkflowStageTrace] = Field(default_factory=list)


class AiGenerateSqlResponse(BaseModel):
    question: str
    generated_sql: str
    validation: SqlValidationResult
    explanation: str


class AiAnalyzeResponse(BaseModel):
    statistics: dict[str, Any]
    python_analysis: dict[str, Any]
    chart_config: ChartConfig | None = None
    insights: AiInsights | None = None


class AiInsightsResponse(BaseModel):
    insights: AiInsights
    computed_summary: dict[str, Any] = Field(default_factory=dict)

