from __future__ import annotations

import json
import time
from typing import Any, AsyncGenerator, TypedDict

import pandas as pd
from langgraph.graph import END, START, StateGraph

from app.core.config import get_settings
from app.core.exceptions import AppException
from app.schemas.ai import (
    AiAnalyzeResponse,
    AiChatResponse,
    AiGenerateSqlResponse,
    AiInsights,
    AiInsightsResponse,
    AnalysisPlan,
    ChartConfig,
    ConversationTurn,
    QuestionUnderstanding,
    SqlExecutionResult,
    SqlValidationResult,
    WorkflowStageTrace,
)
from app.services.chart_recommender import recommend_chart_config
from app.services.dataset_profiler import _load_dataframe, profile_dataset
from app.services.llm_provider import BaseLLMProvider, get_llm_provider
from app.services.python_analytics import run_controlled_analysis
from app.services.sql_validator import execute_readonly_sql, validate_and_sanitize_sql


class AiGraphState(TypedDict, total=False):
    question: str
    dataset_name: str
    filename: str
    df: pd.DataFrame
    history: list[ConversationTurn]
    llm: BaseLLMProvider
    row_limit: int
    timeout_seconds: int
    sql_only: bool

    # Stage outputs
    understanding: QuestionUnderstanding
    schema_context: dict[str, Any]
    plan: AnalysisPlan
    generated_sql: str
    sql_explanation: str
    sql_validation: SqlValidationResult
    execution: SqlExecutionResult | None
    python_analysis: dict[str, Any]
    insights: AiInsights | None
    chart_config: ChartConfig | None
    final_answer: str
    workflow_trace: list[WorkflowStageTrace]


def _append_trace(
    state: AiGraphState,
    stage: str,
    label: str,
    status: str,
    start_ts: float,
    detail: str | None = None,
) -> list[WorkflowStageTrace]:
    trace = list(state.get("workflow_trace") or [])
    trace.append(
        WorkflowStageTrace(
            stage=stage,
            label=label,
            status=status,  # type: ignore[arg-type]
            duration_ms=round((time.perf_counter() - start_ts) * 1000, 2),
            detail=detail,
        )
    )
    return trace


def _format_history(history: list[ConversationTurn]) -> str:
    if not history:
        return "None"
    lines = []
    for turn in history[-6:]:
        sql_note = f" [SQL: {turn.generated_sql}]" if turn.generated_sql else ""
        lines.append(f"{turn.role.upper()}: {turn.content}{sql_note}")
    return "\n".join(lines)


async def node_question_understanding(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    question = (state.get("question") or "").strip()

    if len(question) < 2:
        understanding = QuestionUnderstanding(
            is_valid=False,
            rejection_reason="Please enter a clear analytical question about the selected dataset.",
            intent="invalid",
            normalized_question=question,
        )
        return {
            "understanding": understanding,
            "workflow_trace": _append_trace(
                state,
                "question_understanding",
                "1. Question Understanding",
                "failed",
                start,
                "Empty or too-short question",
            ),
        }

    llm = state["llm"]
    history_text = _format_history(state.get("history") or [])
    system_prompt = (
        "You are Stage 1 (Question Understanding) of a data analytics AI pipeline. "
        "Classify the user's question about a tabular dataset. Return strict JSON with keys: "
        "is_valid (boolean), rejection_reason (string or null), "
        "intent (one of: aggregation, ranking, comparison, trend, distribution, correlation, outlier, missing_data, general_sql, invalid), "
        "is_followup (boolean), referenced_columns (array of strings), "
        "needs_sql (boolean), needs_python_stats (boolean), normalized_question (string). "
        "Mark is_valid=false ONLY if the input is gibberish, completely unrelated to data analysis, or asks to modify/drop/hack systems."
    )
    user_prompt = (
        f"Dataset: {state.get('dataset_name', 'Dataset')}\n"
        f"Recent conversation:\n{history_text}\n\n"
        f"Current question: {question}"
    )

    raw = await llm.generate_json(system_prompt, user_prompt, temperature=0.0)
    try:
        understanding = QuestionUnderstanding.model_validate(raw)
    except Exception:
        understanding = QuestionUnderstanding(
            is_valid=True,
            intent="general_sql",
            normalized_question=question,
        )

    status = "completed" if understanding.is_valid else "failed"
    return {
        "understanding": understanding,
        "workflow_trace": _append_trace(
            state,
            "question_understanding",
            "1. Question Understanding",
            status,
            start,
            f"Intent: {understanding.intent}",
        ),
    }


async def node_schema_retrieval(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    df = state["df"]
    understanding = state["understanding"]

    if not understanding.is_valid:
        return {
            "schema_context": {},
            "workflow_trace": _append_trace(
                state,
                "schema_retrieval",
                "2. Dataset Schema Retrieval",
                "skipped",
                start,
                "Question marked invalid",
            ),
        }

    cols_summary = []
    for col in df.columns:
        s = df[col]
        sample_vals = [str(v) for v in s.dropna().head(3).tolist()]
        cols_summary.append(
            {
                "name": str(col),
                "dtype": str(s.dtype),
                "missing_count": int(s.isna().sum()),
                "unique_count": int(s.nunique(dropna=True)),
                "sample_values": sample_vals,
            }
        )

    schema_context = {
        "table_name": "dataset",
        "total_rows": int(len(df)),
        "total_columns": int(len(df.columns)),
        "columns": cols_summary,
        "is_empty": len(df) == 0,
    }

    return {
        "schema_context": schema_context,
        "workflow_trace": _append_trace(
            state,
            "schema_retrieval",
            "2. Dataset Schema Retrieval",
            "completed",
            start,
            f"{schema_context['total_rows']} rows × {schema_context['total_columns']} cols",
        ),
    }


async def node_analysis_planning(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}

    if not understanding.is_valid or schema.get("is_empty"):
        return {
            "plan": AnalysisPlan(strategy="none", python_operations=[]),
            "workflow_trace": _append_trace(
                state,
                "analysis_planning",
                "3. Analysis Planning",
                "skipped",
                start,
                "Empty dataset or invalid question",
            ),
        }

    llm = state["llm"]
    system_prompt = (
        "You are Stage 3 (Analysis Planning) of a data analytics engine. "
        "Choose the analytical plan based on the schema and question. Return strict JSON with keys: "
        "strategy (string), sql_goal (string), "
        "python_operations (array containing any of: summary, aggregations, trends, category_comparison, correlations, distributions, outliers, missing_analysis), "
        "target_columns (array of exact column names from schema), "
        "preferred_chart (one of: bar, line, area, pie, scatter, kpi, or null)."
    )
    user_prompt = (
        f"Question: {state['question']}\n"
        f"Intent: {understanding.intent}\n"
        f"Schema: {json.dumps(schema)}"
    )

    raw = await llm.generate_json(system_prompt, user_prompt, temperature=0.0)
    try:
        plan = AnalysisPlan.model_validate(raw)
    except Exception:
        plan = AnalysisPlan(strategy="sql_and_stats", python_operations=["summary"])

    return {
        "plan": plan,
        "workflow_trace": _append_trace(
            state,
            "analysis_planning",
            "3. Analysis Planning",
            "completed",
            start,
            f"Ops: {', '.join(plan.python_operations) or 'sql'}",
        ),
    }


async def node_query_generation(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}
    plan = state.get("plan") or AnalysisPlan()

    if not understanding.is_valid or schema.get("is_empty"):
        return {
            "generated_sql": "",
            "sql_explanation": "",
            "workflow_trace": _append_trace(
                state,
                "query_generation",
                "4. Query Generation",
                "skipped",
                start,
            ),
        }

    llm = state["llm"]
    history_text = _format_history(state.get("history") or [])
    row_limit = state.get("row_limit", 500)

    system_prompt = (
        "You are Stage 4 (Text-to-SQL Generator) targeting DuckDB SQL. "
        "CRITICAL RULES:\n"
        "1. Generate ONLY a single read-only SELECT query (WITH CTEs allowed).\n"
        "2. The ONLY accessible table is named `dataset`.\n"
        "3. Use exact column names from the schema, double-quoted if they have spaces or mixed case.\n"
        "4. Never use DDL/DML, comments (-- or /*), semicolons, or external functions.\n"
        f"5. Include a LIMIT <= {row_limit} for multi-row results.\n"
        "Return strict JSON with keys: sql (string), explanation (string)."
    )
    user_prompt = (
        f"Conversation history:\n{history_text}\n\n"
        f"Question: {state['question']}\n"
        f"Analysis goal: {plan.sql_goal or state['question']}\n"
        f"Schema: {json.dumps(schema)}"
    )

    raw = await llm.generate_json(system_prompt, user_prompt, temperature=0.0)
    generated_sql = str(raw.get("sql") or "").strip()
    sql_explanation = str(raw.get("explanation") or "").strip()

    return {
        "generated_sql": generated_sql,
        "sql_explanation": sql_explanation,
        "workflow_trace": _append_trace(
            state,
            "query_generation",
            "4. Query Generation",
            "completed" if generated_sql else "failed",
            start,
        ),
    }


async def node_query_validation(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    generated_sql = state.get("generated_sql") or ""
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}

    if not understanding.is_valid or schema.get("is_empty"):
        return {
            "sql_validation": SqlValidationResult(is_valid=False, reason="Skipped due to invalid question or empty dataset."),
            "workflow_trace": _append_trace(
                state,
                "query_validation",
                "5. Query Validation",
                "skipped",
                start,
            ),
        }

    validation = validate_and_sanitize_sql(generated_sql, row_limit=state.get("row_limit", 500))
    return {
        "sql_validation": validation,
        "generated_sql": validation.sanitized_sql or generated_sql,
        "workflow_trace": _append_trace(
            state,
            "query_validation",
            "5. Query Validation",
            "completed" if validation.is_valid else "failed",
            start,
            validation.reason or f"SELECT validated (LIMIT {validation.applied_limit})",
        ),
    }


async def node_controlled_execution(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}

    if state.get("sql_only") or not understanding.is_valid or schema.get("is_empty"):
        return {
            "execution": None,
            "python_analysis": {},
            "workflow_trace": _append_trace(
                state,
                "controlled_execution",
                "6. Controlled Execution",
                "skipped",
                start,
            ),
        }

    validation = state["sql_validation"]
    if not validation.is_valid or not validation.sanitized_sql:
        return {
            "execution": None,
            "python_analysis": {},
            "workflow_trace": _append_trace(
                state,
                "controlled_execution",
                "6. Controlled Execution",
                "failed",
                start,
                validation.reason or "SQL validation failed; execution blocked.",
            ),
        }

    df = state["df"]
    plan = state.get("plan") or AnalysisPlan()

    execution = execute_readonly_sql(
        df=df,
        validated_sql=validation.sanitized_sql,
        timeout_seconds=state.get("timeout_seconds", 10),
        max_rows=state.get("row_limit", 500),
    )

    python_ops = list(plan.python_operations or ["summary"])
    if understanding.intent == "missing_data" and "missing_analysis" not in python_ops:
        python_ops.append("missing_analysis")
    if understanding.intent == "correlation" and "correlations" not in python_ops:
        python_ops.append("correlations")
    if understanding.intent == "outlier" and "outliers" not in python_ops:
        python_ops.append("outliers")
    if understanding.intent == "trend" and "trends" not in python_ops:
        python_ops.append("trends")
    if understanding.intent == "comparison" and "category_comparison" not in python_ops:
        python_ops.append("category_comparison")

    python_analysis = run_controlled_analysis(
        df=df,
        operations=python_ops,
        target_columns=plan.target_columns,
    )

    return {
        "execution": execution,
        "python_analysis": python_analysis,
        "workflow_trace": _append_trace(
            state,
            "controlled_execution",
            "6. Controlled Execution",
            "completed",
            start,
            f"SQL returned {execution.row_count} rows in {execution.execution_time_ms}ms",
        ),
    }


async def node_result_interpretation(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}
    validation = state.get("sql_validation")
    execution = state.get("execution")

    if state.get("sql_only") or not understanding.is_valid or schema.get("is_empty"):
        return {
            "insights": None,
            "workflow_trace": _append_trace(
                state,
                "result_interpretation",
                "7. Result Interpretation",
                "skipped",
                start,
            ),
        }

    if not validation or not validation.is_valid or execution is None:
        return {
            "insights": None,
            "workflow_trace": _append_trace(
                state,
                "result_interpretation",
                "7. Result Interpretation",
                "failed",
                start,
                "No validated execution results to interpret.",
            ),
        }

    llm = state["llm"]
    computed_context = {
        "sql": validation.sanitized_sql,
        "row_count": execution.row_count,
        "truncated": execution.truncated,
        "sample_rows": execution.rows[:30],
        "python_analysis": state.get("python_analysis") or {},
    }

    system_prompt = (
        "You are Stage 7 (Result Interpretation & AI Insights Generator). "
        "Explain the computed results clearly and accurately. "
        "CRITICAL: Every single number, category, trend, or anomaly you mention MUST come strictly from the provided computed SQL rows and Pandas/NumPy statistics. Never invent or extrapolate statistics. "
        "Return strict JSON with keys: "
        "explanation (concise direct answer in plain English), "
        "key_findings (array of 2-4 factual strings), "
        "trends (array of strings), "
        "anomalies (array of strings), "
        "business_observations (array of strings), "
        "recommendations (array of actionable strings)."
    )
    user_prompt = (
        f"User question: {state['question']}\n"
        f"Computed data & statistics:\n{json.dumps(computed_context)}"
    )

    raw = await llm.generate_json(system_prompt, user_prompt, temperature=0.1)
    try:
        insights = AiInsights.model_validate(raw)
    except Exception:
        insights = AiInsights(
            explanation=str(raw.get("explanation") or "Analysis completed successfully."),
            key_findings=[str(x) for x in (raw.get("key_findings") or [])],
        )

    return {
        "insights": insights,
        "workflow_trace": _append_trace(
            state,
            "result_interpretation",
            "7. Result Interpretation",
            "completed",
            start,
            f"{len(insights.key_findings)} key findings",
        ),
    }


async def node_chart_generation(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    execution = state.get("execution")

    if state.get("sql_only") or not understanding.is_valid or execution is None:
        return {
            "chart_config": None,
            "workflow_trace": _append_trace(
                state,
                "chart_generation",
                "8. Chart Generation",
                "skipped",
                start,
            ),
        }

    plan = state.get("plan") or AnalysisPlan()
    chart_config = recommend_chart_config(
        question=state["question"],
        execution=execution,
        python_analysis=state.get("python_analysis"),
        preferred_chart=plan.preferred_chart,
        intent=understanding.intent,
    )

    return {
        "chart_config": chart_config,
        "workflow_trace": _append_trace(
            state,
            "chart_generation",
            "8. Chart Generation",
            "completed" if chart_config else "skipped",
            start,
            f"Recommended: {chart_config.chart_type}" if chart_config else "No chartable structure",
        ),
    }


async def node_final_response(state: AiGraphState) -> dict[str, Any]:
    start = time.perf_counter()
    understanding = state["understanding"]
    schema = state.get("schema_context") or {}
    validation = state.get("sql_validation")
    insights = state.get("insights")

    if not understanding.is_valid:
        answer = (
            understanding.rejection_reason
            or "Unable to process this request as a dataset analysis question."
        )
    elif schema.get("is_empty"):
        answer = "This dataset contains 0 rows, so there are no records available to analyze."
    elif validation and not validation.is_valid:
        answer = (
            f"Query blocked by security validation: {validation.reason or 'Invalid SQL generated.'}"
        )
    elif insights:
        answer = insights.explanation
    else:
        answer = state.get("sql_explanation") or "Analysis completed."

    return {
        "final_answer": answer,
        "workflow_trace": _append_trace(
            state,
            "final_response",
            "9. Final Response",
            "completed",
            start,
        ),
    }


def build_ai_workflow_graph():
    builder = StateGraph(AiGraphState)
    builder.add_node("question_understanding", node_question_understanding)
    builder.add_node("schema_retrieval", node_schema_retrieval)
    builder.add_node("analysis_planning", node_analysis_planning)
    builder.add_node("query_generation", node_query_generation)
    builder.add_node("query_validation", node_query_validation)
    builder.add_node("controlled_execution", node_controlled_execution)
    builder.add_node("result_interpretation", node_result_interpretation)
    builder.add_node("chart_generation", node_chart_generation)
    builder.add_node("final_response", node_final_response)

    builder.add_edge(START, "question_understanding")
    builder.add_edge("question_understanding", "schema_retrieval")
    builder.add_edge("schema_retrieval", "analysis_planning")
    builder.add_edge("analysis_planning", "query_generation")
    builder.add_edge("query_generation", "query_validation")
    builder.add_edge("query_validation", "controlled_execution")
    builder.add_edge("controlled_execution", "result_interpretation")
    builder.add_edge("result_interpretation", "chart_generation")
    builder.add_edge("chart_generation", "final_response")
    builder.add_edge("final_response", END)

    return builder.compile()


_AI_GRAPH = build_ai_workflow_graph()


async def run_ai_chat_workflow(
    raw_bytes: bytes,
    filename: str,
    question: str,
    dataset_name: str = "Dataset",
    history: list[ConversationTurn] | None = None,
) -> AiChatResponse:
    settings = get_settings()
    llm = get_llm_provider()
    df, _ = _load_dataframe(raw_bytes, filename)

    final_state: AiGraphState = await _AI_GRAPH.ainvoke(
        {
            "question": question,
            "dataset_name": dataset_name,
            "filename": filename,
            "df": df,
            "history": history or [],
            "llm": llm,
            "row_limit": settings.ai_sql_row_limit,
            "timeout_seconds": settings.ai_query_timeout_seconds,
            "sql_only": False,
            "workflow_trace": [],
        }
    )

    return AiChatResponse(
        answer=final_state.get("final_answer", ""),
        generated_sql=final_state.get("generated_sql") or None,
        sql_validation=final_state.get("sql_validation"),
        execution=final_state.get("execution"),
        python_analysis=final_state.get("python_analysis") or {},
        chart_config=final_state.get("chart_config"),
        insights=final_state.get("insights"),
        workflow_trace=final_state.get("workflow_trace") or [],
    )


async def stream_ai_chat_workflow(
    raw_bytes: bytes,
    filename: str,
    question: str,
    dataset_name: str = "Dataset",
    history: list[ConversationTurn] | None = None,
) -> AsyncGenerator[str, None]:
    settings = get_settings()
    llm = get_llm_provider()
    df, _ = _load_dataframe(raw_bytes, filename)

    initial_state: AiGraphState = {
        "question": question,
        "dataset_name": dataset_name,
        "filename": filename,
        "df": df,
        "history": history or [],
        "llm": llm,
        "row_limit": settings.ai_sql_row_limit,
        "timeout_seconds": settings.ai_query_timeout_seconds,
        "sql_only": False,
        "workflow_trace": [],
    }

    accumulated: dict[str, Any] = dict(initial_state)

    try:
        async for chunk in _AI_GRAPH.astream(initial_state, stream_mode="updates"):
            for node_name, update in chunk.items():
                accumulated.update(update)
                trace_list = update.get("workflow_trace") or []
                latest_trace = trace_list[-1].model_dump() if trace_list else {"stage": node_name}

                yield f"event: stage\ndata: {json.dumps(latest_trace)}\n\n"

                if node_name == "query_validation" and update.get("generated_sql"):
                    payload = {
                        "generated_sql": update.get("generated_sql"),
                        "validation": update["sql_validation"].model_dump(),
                    }
                    yield f"event: sql\ndata: {json.dumps(payload)}\n\n"

                if node_name == "controlled_execution" and update.get("execution") is not None:
                    payload = {
                        "execution": update["execution"].model_dump(),
                        "python_analysis": update.get("python_analysis") or {},
                    }
                    yield f"event: execution\ndata: {json.dumps(payload)}\n\n"

                if node_name == "chart_generation" and update.get("chart_config") is not None:
                    yield f"event: chart\ndata: {json.dumps(update['chart_config'].model_dump())}\n\n"

                if node_name == "result_interpretation" and update.get("insights") is not None:
                    insights_obj: AiInsights = update["insights"]
                    yield f"event: insights\ndata: {json.dumps(insights_obj.model_dump())}\n\n"

                    # Stream explanation progressively in clean word chunks
                    words = insights_obj.explanation.split(" ")
                    chunk_size = 6
                    for i in range(0, len(words), chunk_size):
                        piece = " ".join(words[i : i + chunk_size])
                        if i + chunk_size < len(words):
                            piece += " "
                        yield f"event: delta\ndata: {json.dumps({'text': piece})}\n\n"

        final_response = AiChatResponse(
            answer=accumulated.get("final_answer", ""),
            generated_sql=accumulated.get("generated_sql") or None,
            sql_validation=accumulated.get("sql_validation"),
            execution=accumulated.get("execution"),
            python_analysis=accumulated.get("python_analysis") or {},
            chart_config=accumulated.get("chart_config"),
            insights=accumulated.get("insights"),
            workflow_trace=accumulated.get("workflow_trace") or [],
        )
        yield f"event: done\ndata: {json.dumps(final_response.model_dump())}\n\n"
    except AppException as exc:
        yield f"event: error\ndata: {json.dumps({'code': exc.code, 'message': exc.message})}\n\n"
    except Exception:
        yield f"event: error\ndata: {json.dumps({'code': 'STREAM_ERROR', 'message': 'An unexpected error occurred during AI analysis.'})}\n\n"


async def run_generate_sql_workflow(
    raw_bytes: bytes,
    filename: str,
    question: str,
    dataset_name: str = "Dataset",
    history: list[ConversationTurn] | None = None,
) -> AiGenerateSqlResponse:
    settings = get_settings()
    llm = get_llm_provider()
    df, _ = _load_dataframe(raw_bytes, filename)

    final_state: AiGraphState = await _AI_GRAPH.ainvoke(
        {
            "question": question,
            "dataset_name": dataset_name,
            "filename": filename,
            "df": df,
            "history": history or [],
            "llm": llm,
            "row_limit": settings.ai_sql_row_limit,
            "timeout_seconds": settings.ai_query_timeout_seconds,
            "sql_only": True,
            "workflow_trace": [],
        }
    )

    validation = final_state.get("sql_validation") or SqlValidationResult(
        is_valid=False, reason="SQL validation did not complete."
    )
    if not validation.is_valid:
        raise AppException(
            validation.reason or "Generated SQL failed security validation.",
            status_code=400,
            code="SQL_VALIDATION_FAILED",
        )

    return AiGenerateSqlResponse(
        question=question,
        generated_sql=validation.sanitized_sql or "",
        validation=validation,
        explanation=final_state.get("sql_explanation") or "",
    )


async def run_controlled_python_analyze(
    raw_bytes: bytes,
    filename: str,
    operations: list[str] | None = None,
    question: str | None = None,
    include_llm_insights: bool = False,
) -> AiAnalyzeResponse:
    df, _ = _load_dataframe(raw_bytes, filename)
    profile = profile_dataset(raw_bytes, filename, preview_limit=5)
    ops = operations or [
        "summary",
        "category_comparison",
        "trends",
        "correlations",
        "distributions",
        "outliers",
        "missing_analysis",
    ]
    python_analysis = run_controlled_analysis(df, operations=ops)
    chart_config = recommend_chart_config(
        question=question or "Dataset Statistical Analysis",
        execution=None,
        python_analysis=python_analysis,
    )

    insights: AiInsights | None = None
    if include_llm_insights and len(df) > 0:
        llm = get_llm_provider()
        system_prompt = (
            "You are a senior data analyst. Summarize ONLY the provided Pandas/NumPy statistics. "
            "Never invent numbers. Return JSON with keys: explanation, key_findings, trends, anomalies, business_observations, recommendations."
        )
        raw = await llm.generate_json(
            system_prompt,
            f"Question: {question or 'Provide comprehensive statistical insights'}\nStats: {json.dumps(python_analysis)}",
            temperature=0.1,
        )
        insights = AiInsights.model_validate(raw)

    return AiAnalyzeResponse(
        statistics=profile.statistics.model_dump(),
        python_analysis=python_analysis,
        chart_config=chart_config,
        insights=insights,
    )


async def run_insights_generation(
    raw_bytes: bytes,
    filename: str,
    question: str = "Identify key findings, trends, anomalies, and business recommendations.",
) -> AiInsightsResponse:
    analyzed = await run_controlled_python_analyze(
        raw_bytes=raw_bytes,
        filename=filename,
        question=question,
        include_llm_insights=True,
    )
    if analyzed.insights is None:
        return AiInsightsResponse(
            insights=AiInsights(
                explanation="The dataset is empty (0 rows), so no statistical insights can be generated."
            ),
            computed_summary=analyzed.python_analysis,
        )
    return AiInsightsResponse(
        insights=analyzed.insights,
        computed_summary=analyzed.python_analysis,
    )

