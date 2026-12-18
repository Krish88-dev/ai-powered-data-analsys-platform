from __future__ import annotations

import re
from typing import Any

from app.schemas.ai import ChartConfig, ChartSeries, ChartType, KpiMetric, SqlExecutionResult

CHART_PALETTE = [
    "#6366f1",  # Indigo
    "#10b981",  # Emerald
    "#f59e0b",  # Amber
    "#0ea5e9",  # Sky
    "#ec4899",  # Pink
    "#8b5cf6",  # Violet
]

DATE_VALUE_RE = re.compile(r"^\d{4}[-/]\d{1,2}([-/]\d{1,2})?")


def _is_numeric_value(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def _is_date_column(rows: list[dict[str, Any]], col: str) -> bool:
    col_lower = col.lower()
    if any(tok in col_lower for tok in ("date", "time", "month", "year", "day", "week", "period")):
        return True
    sample = [r.get(col) for r in rows[:10] if r.get(col) is not None]
    if not sample:
        return False
    matches = sum(1 for v in sample if isinstance(v, str) and DATE_VALUE_RE.match(v))
    return matches >= max(1, int(len(sample) * 0.7))


def recommend_chart_config(
    question: str,
    execution: SqlExecutionResult | None,
    python_analysis: dict[str, Any] | None = None,
    preferred_chart: ChartType | None = None,
    intent: str | None = None,
) -> ChartConfig | None:
    # 1. Primary source: SQL query execution results
    if execution and execution.rows and execution.columns:
        rows = execution.rows
        cols = execution.columns

        # Single-row KPI metrics
        if len(rows) == 1:
            row = rows[0]
            kpis = [
                KpiMetric(label=col.replace("_", " ").title(), value=row.get(col))
                for col in cols[:6]
            ]
            return ChartConfig(
                chart_type="kpi",
                title="Computed Metric Summary",
                subtitle=question,
                kpis=kpis,
                data=rows,
            )

        numeric_cols = [
            c for c in cols if any(_is_numeric_value(r.get(c)) for r in rows[:15])
        ]
        non_numeric_cols = [c for c in cols if c not in numeric_cols]

        # Scatter plot when 2+ numeric cols and no category label (or explicitly requested)
        if (preferred_chart == "scatter" or intent == "correlation") and len(numeric_cols) >= 2:
            x_col = numeric_cols[0]
            y_col = numeric_cols[1]
            return ChartConfig(
                chart_type="scatter",
                title=f"{y_col} vs {x_col}",
                subtitle=question,
                x_key=x_col,
                series=[ChartSeries(dataKey=y_col, name=y_col, color=CHART_PALETTE[0])],
                data=rows[:200],
            )

        if non_numeric_cols and numeric_cols:
            x_col = non_numeric_cols[0]
            y_cols = numeric_cols[:4]

            is_time = _is_date_column(rows, x_col) or intent == "trend"

            chart_type: ChartType
            if preferred_chart and preferred_chart in ("bar", "line", "area", "pie"):
                chart_type = preferred_chart
            elif is_time:
                chart_type = "area" if len(y_cols) == 1 else "line"
            elif (
                len(rows) <= 7
                and len(y_cols) == 1
                and all((rows[i].get(y_cols[0]) or 0) >= 0 for i in range(len(rows)))
                and ("share" in question.lower() or "percentage" in question.lower() or "proportion" in question.lower() or "breakdown" in question.lower())
            ):
                chart_type = "pie"
            else:
                chart_type = "bar"

            series = [
                ChartSeries(
                    dataKey=col,
                    name=col.replace("_", " ").title(),
                    color=CHART_PALETTE[idx % len(CHART_PALETTE)],
                )
                for idx, col in enumerate(y_cols)
            ]

            return ChartConfig(
                chart_type=chart_type,
                title=f"{', '.join(s.name for s in series)} by {x_col.replace('_', ' ').title()}",
                subtitle=question,
                x_key=x_col,
                series=series,
                data=rows[:100],
            )

        # Fallback: 2+ numeric columns without a non-numeric x-axis
        if len(numeric_cols) >= 2:
            x_col = numeric_cols[0]
            y_col = numeric_cols[1]
            return ChartConfig(
                chart_type="scatter" if len(rows) > 10 else "bar",
                title=f"{y_col} by {x_col}",
                subtitle=question,
                x_key=x_col,
                series=[ChartSeries(dataKey=y_col, name=y_col, color=CHART_PALETTE[0])],
                data=rows[:100],
            )

    # 2. Fallback: Pandas distributions or trends if SQL returned no chartable shape
    if python_analysis:
        trends = python_analysis.get("trends")
        if trends and trends.get("has_time_series") and trends.get("points"):
            metric = trends.get("metric_column", "Value")
            return ChartConfig(
                chart_type="line",
                title=f"{metric} Trend Over Time",
                subtitle=question,
                x_key="period",
                series=[ChartSeries(dataKey="sum", name=metric, color=CHART_PALETTE[0])],
                data=trends["points"],
            )

        distributions = python_analysis.get("distributions", {}).get("distributions", [])
        if distributions:
            dist = distributions[0]
            return ChartConfig(
                chart_type="bar",
                title=f"Distribution of {dist['column']}",
                subtitle=question,
                x_key="range",
                series=[ChartSeries(dataKey="count", name="Frequency", color=CHART_PALETTE[0])],
                data=dist["bins"],
            )

    return None

