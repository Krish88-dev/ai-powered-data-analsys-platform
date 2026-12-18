from __future__ import annotations

import io
import json
from typing import Any

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.llm_provider import BaseLLMProvider, set_llm_provider_override
from app.services.sql_validator import validate_and_sanitize_sql

client = TestClient(app)


class DeterministicTestLLM(BaseLLMProvider):
    """Test-only LLM adapter returning realistic structured outputs to verify SQL execution, Pandas math, and security."""

    def __init__(self, force_malicious_sql: str | None = None) -> None:
        self.force_malicious_sql = force_malicious_sql

    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> dict[str, Any]:
        if "Stage 1 (Question Understanding)" in system_prompt:
            q_line = [l for l in user_prompt.splitlines() if l.startswith("Current question:")]
            q = q_line[0].replace("Current question:", "").strip().lower() if q_line else ""
            if "asdfgh" in q or "pizza recipe" in q or len(q) < 2:
                return {
                    "is_valid": False,
                    "rejection_reason": "This question does not relate to analyzing the selected dataset.",
                    "intent": "invalid",
                    "is_followup": False,
                    "referenced_columns": [],
                    "needs_sql": False,
                    "needs_python_stats": False,
                    "normalized_question": q,
                }
            intent = "general_sql"
            if "trend" in q or "over time" in q or "month" in q:
                intent = "trend"
            elif "compare" in q or "by region" in q or "category" in q:
                intent = "comparison"
            elif "highest" in q or "lowest" in q or "top" in q:
                intent = "ranking"
            elif "missing" in q or "null" in q:
                intent = "missing_data"
            elif "total" in q or "average" in q or "sum" in q:
                intent = "aggregation"
            return {
                "is_valid": True,
                "rejection_reason": None,
                "intent": intent,
                "is_followup": "instead" in q or "those" in q,
                "referenced_columns": [],
                "needs_sql": True,
                "needs_python_stats": True,
                "normalized_question": q,
            }

        if "Stage 3 (Analysis Planning)" in system_prompt:
            q_line = [l for l in user_prompt.splitlines() if l.startswith("Question:")]
            q = q_line[0].replace("Question:", "").strip().lower() if q_line else ""
            ops = ["summary"]
            chart = None
            if "trend" in q or "over time" in q:
                ops.append("trends")
                chart = "line"
            if "region" in q or "category" in q or "compare" in q:
                ops.append("category_comparison")
                chart = "bar"
            if "missing" in q or "null" in q:
                ops.append("missing_analysis")
            if "outlier" in q:
                ops.append("outliers")
            return {
                "strategy": "sql_and_stats",
                "sql_goal": "Answer the user question via read-only DuckDB SQL",
                "python_operations": ops,
                "target_columns": [],
                "preferred_chart": chart,
            }

        if "Stage 4 (Text-to-SQL Generator)" in system_prompt:
            if self.force_malicious_sql:
                return {"sql": self.force_malicious_sql, "explanation": "Attempted query"}

            q_line = [l for l in user_prompt.splitlines() if l.startswith("Question:")]
            q = q_line[0].replace("Question:", "").strip().lower() if q_line else ""
            if "total" in q and "average" in q:
                return {
                    "sql": "SELECT SUM(revenue) AS total_revenue, AVG(revenue) AS avg_revenue, COUNT(*) AS order_count FROM dataset",
                    "explanation": "Computes total revenue, average revenue, and total rows.",
                }
            if "highest" in q or "lowest" in q:
                return {
                    "sql": "SELECT product, revenue FROM dataset WHERE revenue IS NOT NULL ORDER BY revenue DESC",
                    "explanation": "Lists products ordered from highest to lowest revenue.",
                }
            if "region" in q or "compare" in q:
                return {
                    "sql": "SELECT region, SUM(revenue) AS total_revenue, COUNT(*) AS orders FROM dataset GROUP BY region ORDER BY total_revenue DESC",
                    "explanation": "Aggregates total revenue by region.",
                }
            if "trend" in q or "over time" in q:
                return {
                    "sql": "SELECT order_date, SUM(revenue) AS daily_revenue FROM dataset GROUP BY order_date ORDER BY order_date ASC",
                    "explanation": "Aggregates daily revenue chronologically.",
                }
            if "missing" in q:
                return {
                    "sql": "SELECT COUNT(*) AS total_rows, SUM(CASE WHEN revenue IS NULL THEN 1 ELSE 0 END) AS missing_revenue FROM dataset",
                    "explanation": "Counts total rows and missing revenue entries.",
                }
            return {
                "sql": "SELECT * FROM dataset LIMIT 100",
                "explanation": "Returns dataset sample.",
            }

        if "Stage 7 (Result Interpretation" in system_prompt:
            # Parse actual computed data from prompt so assertions verify grounded data
            marker = "Computed data & statistics:\n"
            idx = user_prompt.find(marker)
            computed = json.loads(user_prompt[idx + len(marker) :]) if idx != -1 else {}
            row_count = computed.get("row_count", 0)
            sample = computed.get("sample_rows", [])
            return {
                "explanation": f"Computed {row_count} result row(s). First row: {sample[0] if sample else 'none'}.",
                "key_findings": [f"Query returned {row_count} row(s)."],
                "trends": [],
                "anomalies": [],
                "business_observations": ["Grounded strictly in executed SQL output."],
                "recommendations": ["Continue monitoring key metrics."],
            }

        return {
            "explanation": "Statistical summary generated.",
            "key_findings": ["Computed directly via Pandas."],
            "trends": [],
            "anomalies": [],
            "business_observations": [],
            "recommendations": [],
        }


SAMPLE_CSV = (
    "order_date,region,product,revenue\n"
    "2026-01-01,North,Widget A,100.0\n"
    "2026-01-02,South,Widget B,250.0\n"
    "2026-01-03,North,Widget C,150.0\n"
    "2026-01-04,East,Widget D,\n"
    "2026-01-05,West,Widget E,500.0\n"
).encode("utf-8")


def test_llm_not_configured_returns_503(monkeypatch: Any):
    from types import SimpleNamespace

    set_llm_provider_override(None)
    monkeypatch.setattr(
        "app.services.llm_provider.get_settings",
        lambda: SimpleNamespace(llm_provider="gemini", resolved_api_key=None),
    )
    res = client.post(
        "/api/v1/ai/chat",
        files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
        data={"question": "What is the total revenue?"},
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "LLM_NOT_CONFIGURED"


def test_simple_aggregation_and_kpi_chart():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "What is the total and average revenue?"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["sql_validation"]["is_valid"] is True
        row = data["execution"]["rows"][0]
        assert row["total_revenue"] == 1000.0
        assert row["avg_revenue"] == 250.0
        assert row["order_count"] == 5
        assert data["chart_config"]["chart_type"] == "kpi"
        assert len(data["workflow_trace"]) == 9
    finally:
        set_llm_provider_override(None)


def test_highest_and_lowest_values():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Which products have the highest and lowest revenue?"},
        )
        assert res.status_code == 200
        rows = res.json()["data"]["execution"]["rows"]
        assert rows[0]["product"] == "Widget E"
        assert rows[0]["revenue"] == 500.0
        assert rows[-1]["product"] == "Widget A"
        assert rows[-1]["revenue"] == 100.0
    finally:
        set_llm_provider_override(None)


def test_category_comparison_and_bar_chart():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Compare total revenue by region"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["chart_config"]["chart_type"] == "bar"
        assert data["chart_config"]["x_key"] == "region"
        assert len(data["python_analysis"]["category_comparison"]["comparisons"]) >= 3
    finally:
        set_llm_provider_override(None)


def test_time_series_trend_and_line_chart():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Show revenue trend over time"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["chart_config"]["chart_type"] in ("line", "area")
        assert data["python_analysis"]["trends"]["has_time_series"] is True
        assert data["python_analysis"]["trends"]["direction"] == "upward"
    finally:
        set_llm_provider_override(None)


def test_missing_data_analysis():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "How many missing revenue rows exist?"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["execution"]["rows"][0]["missing_revenue"] == 1
        assert data["python_analysis"]["missing_analysis"]["total_missing_cells"] == 1
    finally:
        set_llm_provider_override(None)


def test_invalid_question_rejected_gracefully():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "asdfgh give me a pizza recipe"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["execution"] is None
        assert data["workflow_trace"][0]["status"] == "failed"
    finally:
        set_llm_provider_override(None)


def test_sql_injection_attempts_blocked():
    # Direct AST validator checks
    attacks = [
        "SELECT * FROM dataset; DROP TABLE dataset;",
        "DELETE FROM dataset WHERE 1=1",
        "SELECT * FROM information_schema.tables",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM dataset -- comment bypass",
        "SELECT * FROM dataset /* block comment */",
        "UPDATE dataset SET revenue = 0",
    ]
    for sql in attacks:
        validation = validate_and_sanitize_sql(sql)
        assert validation.is_valid is False, f"Expected SQL attack to be blocked: {sql}"

    # End-to-end LangGraph block when LLM emits malicious SQL
    set_llm_provider_override(
        DeterministicTestLLM(force_malicious_sql="SELECT * FROM dataset; DROP TABLE datasets;")
    )
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Show revenue"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["sql_validation"]["is_valid"] is False
        assert data["execution"] is None
        assert "blocked" in data["answer"].lower()
    finally:
        set_llm_provider_override(None)


def test_large_dataset_handling_and_row_limits():
    rng = np.random.default_rng(42)
    n_rows = 25_000
    large_df = pd.DataFrame(
        {
            "order_date": pd.date_range("2025-01-01", periods=n_rows, freq="min").astype(str),
            "region": rng.choice(["North", "South", "East", "West"], size=n_rows),
            "product": rng.choice(["A", "B", "C"], size=n_rows),
            "revenue": rng.normal(150.0, 30.0, size=n_rows).round(2),
        }
    )
    buf = io.BytesIO()
    large_df.to_csv(buf, index=False)
    buf.seek(0)

    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("large.csv", buf.getvalue(), "text/csv")},
            data={"question": "Show sample rows"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["execution"]["row_count"] <= 500
        assert data["python_analysis"]["summary"]["total_rows"] == n_rows
    finally:
        set_llm_provider_override(None)


def test_empty_dataset_handling():
    empty_csv = b"order_date,region,product,revenue\n"
    set_llm_provider_override(DeterministicTestLLM())
    try:
        res = client.post(
            "/api/v1/ai/chat",
            files={"file": ("empty.csv", empty_csv, "text/csv")},
            data={"question": "What is the total revenue?"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert "0 rows" in data["answer"]
    finally:
        set_llm_provider_override(None)


def test_streaming_sse_and_other_ai_endpoints():
    set_llm_provider_override(DeterministicTestLLM())
    try:
        # Streaming SSE
        with client.stream(
            "POST",
            "/api/v1/ai/chat",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Compare total revenue by region", "stream": "true"},
        ) as stream_res:
            assert stream_res.status_code == 200
            body = "".join(stream_res.iter_text())
            assert "event: stage" in body
            assert "event: sql" in body
            assert "event: chart" in body
            assert "event: done" in body

        # Generate SQL only
        sql_res = client.post(
            "/api/v1/ai/generate-sql",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
            data={"question": "Compare total revenue by region"},
        )
        assert sql_res.status_code == 200
        assert sql_res.json()["data"]["validation"]["is_valid"] is True

        # Controlled Python analyze (works directly with Pandas & NumPy)
        analyze_res = client.post(
            "/api/v1/ai/analyze",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
        )
        assert analyze_res.status_code == 200
        assert analyze_res.json()["data"]["statistics"]["total_records"] == 5

        # Insights endpoint
        insights_res = client.post(
            "/api/v1/ai/insights",
            files={"file": ("sales.csv", SAMPLE_CSV, "text/csv")},
        )
        assert insights_res.status_code == 200
        assert len(insights_res.json()["data"]["insights"]["key_findings"]) >= 1
    finally:
        set_llm_provider_override(None)


def test_sql_validator_allows_keyword_column_names_and_blocks_cte_injections():
    allowed = [
        'SELECT "update", "set", COUNT(*) AS total FROM dataset GROUP BY "update", "set"',
        "SELECT revenue FROM dataset WHERE status = 'create' OR note = 'replace'",
        "WITH agg AS (SELECT region, SUM(revenue) AS rev FROM dataset GROUP BY region) SELECT * FROM agg",
    ]
    for sql in allowed:
        validation = validate_and_sanitize_sql(sql)
        assert validation.is_valid is True, f"Expected safe SQL to be allowed: {sql} -> {validation.reason}"

    blocked = [
        "WITH cte AS (SELECT * FROM dataset) DELETE FROM dataset",
        "CREATE TABLE evil AS SELECT * FROM dataset",
        "COPY dataset TO '/tmp/leak.csv'",
        "ATTACH '/tmp/other.db' AS ext",
        "PRAGMA table_info('dataset')",
        "SELECT * FROM pg_catalog.pg_tables",
    ]
    for sql in blocked:
        validation = validate_and_sanitize_sql(sql)
        assert validation.is_valid is False, f"Expected dangerous SQL to be blocked: {sql}"
