from __future__ import annotations

import time
from typing import Any, Literal, TypedDict

import pandas as pd
from langgraph.graph import END, START, StateGraph

from app.core.config import get_settings
from app.schemas.ai import AiInsights, ChartConfig, SqlExecutionResult
from app.schemas.ml import (
    AgentExecutionTrace,
    AnomalyAlgorithm,
    AnomalyDetectionData,
    ForecastAlgorithm,
    MultiAgentRunData,
    PredictiveAnalyticsData,
)
from app.services.anomaly_detector import detect_anomalies
from app.services.chart_recommender import recommend_chart_config
from app.services.dataset_profiler import _load_dataframe
from app.services.llm_provider import get_llm_provider
from app.services.predictive_engine import run_predictive_forecast
from app.services.python_analytics import run_controlled_analysis
from app.services.sql_validator import execute_readonly_sql, validate_and_sanitize_sql


class MultiAgentState(TypedDict, total=False):
    task: str
    dataset_name: str
    filename: str
    df: pd.DataFrame
    target_column: str | None
    anomaly_algorithm: AnomalyAlgorithm
    forecast_algorithm: ForecastAlgorithm
    require_approval: bool
    approved: bool

    # Conditional routing queue
    pending_agents: list[str]
    route_taken: list[str]
    next_agent: str
    requires_approval: bool
    approval_prompt: str | None
    pending_action: str | None

    # Shared structured results
    python_analysis: dict[str, Any]
    generated_sql: str | None
    execution: SqlExecutionResult | None
    anomaly_result: AnomalyDetectionData | None
    prediction_result: PredictiveAnalyticsData | None
    chart_config: ChartConfig | None
    insights: AiInsights | None
    report_summary: dict[str, Any] | None
    final_answer: str

    # Tracking & error recovery
    agent_trace: list[AgentExecutionTrace]
    errors_recovered: list[str]
    total_tokens_estimated: int


def _estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def _record_agent(
    state: MultiAgentState,
    agent: str,
    status: Literal["completed", "skipped", "failed", "awaiting_approval"],
    start: float,
    summary: str,
    tokens: int = 0,
) -> dict[str, Any]:
    trace = list(state.get("agent_trace") or [])
    trace.append(
        AgentExecutionTrace(
            agent=agent,
            status=status,
            duration_ms=round((time.perf_counter() - start) * 1000, 2),
            summary=summary,
            tokens_estimated=tokens,
        )
    )
    return {
        "agent_trace": trace,
        "total_tokens_estimated": (state.get("total_tokens_estimated") or 0) + tokens,
    }


def _plan_routes_deterministically(task: str) -> tuple[list[str], bool]:
    """Plan specialist agents without unnecessary LLM calls when intent is unambiguous."""
    q = task.lower()
    agents: list[str] = ["data_analyst"]
    is_consequential = False

    if any(k in q for k in ("sql", "query", "select", "top ", "highest", "lowest", "compare", "group by", "total", "average")):
        agents.append("sql_agent")

    if any(k in q for k in ("anomaly", "anomalies", "outlier", "abnormal", "fraud", "forecast", "predict", "arima", "regression", "random forest")):
        agents.append("ml_agent")
        if "train" in q or "retrain" in q:
            is_consequential = True

    agents.append("visualization_agent")

    if any(k in q for k in ("report", "pdf", "executive summary", "export")):
        agents.append("report_agent")
        is_consequential = True

    return agents, is_consequential


async def supervisor_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()

    # Initial planning pass
    if not state.get("route_taken") and not state.get("pending_agents"):
        planned, is_consequential = _plan_routes_deterministically(state.get("task", ""))

        # Human-in-the-loop approval gate for consequential actions (e.g. report generation)
        if state.get("require_approval") and is_consequential and not state.get("approved"):
            action_label = "PDF Report & Multi-Model ML Execution" if "report_agent" in planned else "Multi-Model ML Pipeline"
            rec = _record_agent(
                state,
                "supervisor_agent",
                "awaiting_approval",
                start,
                f"Paused for human approval before running {action_label}.",
            )
            return {
                **rec,
                "requires_approval": True,
                "pending_action": action_label,
                "approval_prompt": (
                    f"Confirm execution of consequential action: {action_label} "
                    f"(planned agents: {', '.join(planned)})."
                ),
                "next_agent": "END",
                "final_answer": f"Awaiting human approval to execute {action_label}.",
            }

        next_agent = planned[0]
        remaining = planned[1:]
        rec = _record_agent(
            state,
            "supervisor_agent",
            "completed",
            start,
            f"Planned workflow: {' -> '.join(planned)}",
        )
        return {
            **rec,
            "pending_agents": remaining,
            "route_taken": [next_agent],
            "next_agent": next_agent,
            "requires_approval": False,
        }

    # Subsequent routing passes
    pending = list(state.get("pending_agents") or [])
    if not pending:
        # Synthesize final answer once all agents finish
        parts: list[str] = []
        if state.get("insights") and state["insights"].explanation:
            parts.append(state["insights"].explanation)
        if state.get("anomaly_result"):
            parts.append(state["anomaly_result"].summary)
        if state.get("prediction_result"):
            p = state["prediction_result"]
            parts.append(
                f"Forecast ({p.algorithm}) for '{p.target_column}' achieved R²={p.metrics.r2}, MAE={p.metrics.mae}, RMSE={p.metrics.rmse}."
            )
        if state.get("report_summary"):
            parts.append("Executive report summary prepared and ready for PDF export.")
        if not parts:
            stats = (state.get("python_analysis") or {}).get("summary", {})
            parts.append(
                f"Multi-agent analysis completed across {stats.get('total_rows', len(state['df']))} rows."
            )

        rec = _record_agent(state, "supervisor_agent", "completed", start, "Workflow finalized.")
        return {
            **rec,
            "next_agent": "END",
            "final_answer": " ".join(parts),
        }

    next_agent = pending[0]
    remaining = pending[1:]
    route_taken = list(state.get("route_taken") or []) + [next_agent]
    return {
        "pending_agents": remaining,
        "route_taken": route_taken,
        "next_agent": next_agent,
    }


async def data_analyst_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()
    df = state["df"]
    try:
        analysis = run_controlled_analysis(
            df,
            operations=["summary", "category_comparison", "trends", "correlations", "missing_analysis"],
        )
        rec = _record_agent(
            state,
            "data_analyst_agent",
            "completed",
            start,
            f"Computed Pandas/NumPy statistics across {len(df)} rows.",
        )
        return {**rec, "python_analysis": analysis}
    except Exception as exc:
        errors = list(state.get("errors_recovered") or []) + [f"DataAnalystAgent recovered: {exc}"]
        rec = _record_agent(state, "data_analyst_agent", "failed", start, str(exc))
        return {**rec, "errors_recovered": errors, "python_analysis": {}}


async def sql_agent_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()
    df = state["df"]
    settings = get_settings()
    tokens = 0

    try:
        # Avoid unnecessary LLM calls if no API key is configured; fallback gracefully to summary SQL
        if settings.resolved_api_key:
            llm = get_llm_provider()
            schema_cols = [{"name": str(c), "dtype": str(df[c].dtype)} for c in df.columns]
            prompt = f"Question: {state['task']}\nSchema for table `dataset`: {schema_cols}"
            raw = await llm.generate_json(
                "Generate a single read-only DuckDB SELECT query on table `dataset`. Return JSON: {\"sql\": \"...\"}.",
                prompt,
                temperature=0.0,
            )
            tokens = _estimate_tokens(prompt + str(raw))
            candidate_sql = str(raw.get("sql") or "")
        else:
            candidate_sql = f"SELECT * FROM dataset LIMIT {min(50, settings.ai_sql_row_limit)}"

        validation = validate_and_sanitize_sql(candidate_sql, row_limit=settings.ai_sql_row_limit)
        if not validation.is_valid or not validation.sanitized_sql:
            raise ValueError(validation.reason or "Generated SQL failed validation")

        exec_res = execute_readonly_sql(
            df,
            validation.sanitized_sql,
            timeout_seconds=settings.ai_query_timeout_seconds,
            max_rows=settings.ai_sql_row_limit,
        )
        rec = _record_agent(
            state,
            "sql_agent",
            "completed",
            start,
            f"Validated & executed SELECT returning {exec_res.row_count} rows.",
            tokens=tokens,
        )
        return {**rec, "generated_sql": validation.sanitized_sql, "execution": exec_res}
    except Exception as exc:
        errors = list(state.get("errors_recovered") or []) + [f"SQLAgent recovered: {exc}"]
        rec = _record_agent(state, "sql_agent", "failed", start, str(exc), tokens=tokens)
        return {**rec, "errors_recovered": errors}


async def ml_agent_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()
    df = state["df"]
    q = state.get("task", "").lower()
    errors = list(state.get("errors_recovered") or [])

    anomaly_res: AnomalyDetectionData | None = None
    pred_res: PredictiveAnalyticsData | None = None
    summaries: list[str] = []

    run_anomaly = any(k in q for k in ("anomal", "outlier", "abnormal", "fraud")) or not any(
        k in q for k in ("forecast", "predict", "arima", "regression", "random forest")
    )
    run_forecast = any(k in q for k in ("forecast", "predict", "arima", "regression", "random forest"))

    if run_anomaly:
        try:
            anomaly_res = detect_anomalies(
                df,
                algorithm=state.get("anomaly_algorithm", "isolation_forest"),
            )
            summaries.append(f"Anomalies: {anomaly_res.anomaly_count}")
        except Exception as exc:
            errors.append(f"MLAgent (Anomaly) recovered: {exc}")

    if run_forecast:
        try:
            target = state.get("target_column")
            if not target:
                num_cols = [str(c) for c in df.columns if pd.api.types.is_numeric_dtype(df[c]) and not pd.api.types.is_bool_dtype(df[c])]
                target = num_cols[-1] if num_cols else None
            if target:
                pred_res = run_predictive_forecast(
                    df,
                    target_column=target,
                    algorithm=state.get("forecast_algorithm", "random_forest"),
                    horizon=8,
                )
                summaries.append(f"Forecast R²={pred_res.metrics.r2}")
        except Exception as exc:
            errors.append(f"MLAgent (Forecast) recovered: {exc}")

    status: Literal["completed", "failed"] = "completed" if (anomaly_res or pred_res) else "failed"
    rec = _record_agent(
        state,
        "ml_agent",
        status,
        start,
        "; ".join(summaries) if summaries else "No ML models succeeded.",
    )
    return {
        **rec,
        "anomaly_result": anomaly_res,
        "prediction_result": pred_res,
        "errors_recovered": errors,
    }


async def visualization_agent_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()
    chart = None
    if state.get("prediction_result") and state["prediction_result"].chart_config:
        chart = state["prediction_result"].chart_config
    elif state.get("anomaly_result") and state["anomaly_result"].chart_config:
        chart = state["anomaly_result"].chart_config
    else:
        chart = recommend_chart_config(
            question=state.get("task", ""),
            execution=state.get("execution"),
            python_analysis=state.get("python_analysis"),
        )

    rec = _record_agent(
        state,
        "visualization_agent",
        "completed" if chart else "skipped",
        start,
        f"Generated {chart.chart_type} chart spec." if chart else "No chartable structure.",
    )
    return {**rec, "chart_config": chart}


async def report_agent_node(state: MultiAgentState) -> dict[str, Any]:
    start = time.perf_counter()
    stats = (state.get("python_analysis") or {}).get("summary", {})
    anomaly = state.get("anomaly_result")
    pred = state.get("prediction_result")

    findings = []
    if stats:
        findings.append(f"Analyzed {stats.get('total_rows', 0)} records across {stats.get('total_columns', 0)} columns.")
    if anomaly:
        findings.append(anomaly.summary)
    if pred:
        findings.append(f"Predictive model ({pred.algorithm}) on '{pred.target_column}' achieved R²={pred.metrics.r2}, RMSE={pred.metrics.rmse}.")

    insights = AiInsights(
        explanation=" ".join(findings) if findings else "Analytical report prepared from computed dataset metrics.",
        key_findings=findings,
        anomalies=[r.explanation for r in anomaly.flagged_records[:3]] if anomaly else [],
        recommendations=["Download the full PDF report for detailed charts, methodology, and tables."],
    )

    report_summary = {
        "dataset_name": state.get("dataset_name"),
        "rows_analyzed": stats.get("total_rows", len(state["df"])),
        "anomaly_count": anomaly.anomaly_count if anomaly else 0,
        "prediction_r2": pred.metrics.r2 if pred else None,
        "ready_for_pdf": True,
    }

    rec = _record_agent(
        state,
        "report_agent",
        "completed",
        start,
        "Structured executive summary compiled for PDF export.",
    )
    return {**rec, "insights": insights, "report_summary": report_summary}


def _route_from_supervisor(state: MultiAgentState) -> str:
    return state.get("next_agent") or "END"


def build_multi_agent_graph():
    builder = StateGraph(MultiAgentState)
    builder.add_node("supervisor", supervisor_node)
    builder.add_node("data_analyst", data_analyst_node)
    builder.add_node("sql_agent", sql_agent_node)
    builder.add_node("ml_agent", ml_agent_node)
    builder.add_node("visualization_agent", visualization_agent_node)
    builder.add_node("report_agent", report_agent_node)

    builder.add_edge(START, "supervisor")
    builder.add_conditional_edges(
        "supervisor",
        _route_from_supervisor,
        {
            "data_analyst": "data_analyst",
            "sql_agent": "sql_agent",
            "ml_agent": "ml_agent",
            "visualization_agent": "visualization_agent",
            "report_agent": "report_agent",
            "END": END,
        },
    )

    for specialist in ("data_analyst", "sql_agent", "ml_agent", "visualization_agent", "report_agent"):
        builder.add_edge(specialist, "supervisor")

    return builder.compile()


_MULTI_AGENT_GRAPH = build_multi_agent_graph()


async def run_multi_agent_workflow(
    raw_bytes: bytes,
    filename: str,
    task: str,
    dataset_name: str = "Dataset",
    target_column: str | None = None,
    anomaly_algorithm: AnomalyAlgorithm = "isolation_forest",
    forecast_algorithm: ForecastAlgorithm = "random_forest",
    require_approval: bool = False,
    approved: bool = False,
) -> MultiAgentRunData:
    df, _ = _load_dataframe(raw_bytes, filename)

    final_state: MultiAgentState = await _MULTI_AGENT_GRAPH.ainvoke(
        {
            "task": task,
            "dataset_name": dataset_name,
            "filename": filename,
            "df": df,
            "target_column": target_column,
            "anomaly_algorithm": anomaly_algorithm,
            "forecast_algorithm": forecast_algorithm,
            "require_approval": require_approval,
            "approved": approved,
            "pending_agents": [],
            "route_taken": [],
            "agent_trace": [],
            "errors_recovered": [],
            "total_tokens_estimated": 0,
        }
    )

    return MultiAgentRunData(
        answer=final_state.get("final_answer", ""),
        route_taken=final_state.get("route_taken") or [],
        requires_approval=bool(final_state.get("requires_approval", False)),
        approval_prompt=final_state.get("approval_prompt"),
        pending_action=final_state.get("pending_action"),
        generated_sql=final_state.get("generated_sql"),
        execution=final_state.get("execution"),
        python_analysis=final_state.get("python_analysis") or {},
        anomaly_result=final_state.get("anomaly_result"),
        prediction_result=final_state.get("prediction_result"),
        chart_config=final_state.get("chart_config"),
        insights=final_state.get("insights"),
        report_summary=final_state.get("report_summary"),
        agent_trace=final_state.get("agent_trace") or [],
        errors_recovered=final_state.get("errors_recovered") or [],
        total_tokens_estimated=final_state.get("total_tokens_estimated") or 0,
    )

