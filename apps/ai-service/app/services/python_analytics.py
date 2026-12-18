from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd


def _safe_num(value: Any, decimals: int = 4) -> float | None:
    if value is None or pd.isna(value):
        return None
    val = float(value)
    if math.isnan(val) or math.isinf(val):
        return None
    return round(val, decimals)


def _detect_columns(df: pd.DataFrame) -> dict[str, list[str]]:
    numeric_cols: list[str] = []
    categorical_cols: list[str] = []
    datetime_cols: list[str] = []

    for col in df.columns:
        series = df[col]
        if pd.api.types.is_bool_dtype(series):
            categorical_cols.append(str(col))
        elif pd.api.types.is_numeric_dtype(series):
            numeric_cols.append(str(col))
        elif pd.api.types.is_datetime64_any_dtype(series):
            datetime_cols.append(str(col))
        else:
            non_null = series.dropna().astype(str).head(50)
            if len(non_null) > 0 and non_null.str.contains(r"^\d{4}[-/]\d{1,2}[-/]\d{1,2}", regex=True).mean() >= 0.8:
                datetime_cols.append(str(col))
            else:
                categorical_cols.append(str(col))

    return {
        "numerical": numeric_cols,
        "categorical": categorical_cols,
        "datetime": datetime_cols,
    }


def compute_summary(df: pd.DataFrame, target_columns: list[str] | None = None) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]
    if not num_cols:
        num_cols = cols_map["numerical"][:8]

    numeric_summaries: dict[str, dict[str, Any]] = {}
    for col in num_cols:
        s = pd.to_numeric(df[col], errors="coerce").dropna()
        if len(s) == 0:
            continue
        numeric_summaries[col] = {
            "count": int(len(s)),
            "sum": _safe_num(s.sum()),
            "mean": _safe_num(s.mean()),
            "median": _safe_num(s.median()),
            "std": _safe_num(s.std(ddof=1)) if len(s) > 1 else 0.0,
            "min": _safe_num(s.min()),
            "max": _safe_num(s.max()),
        }

    return {
        "total_rows": int(len(df)),
        "total_columns": int(len(df.columns)),
        "numeric_summary": numeric_summaries,
    }


def compute_aggregations_and_categories(
    df: pd.DataFrame, target_columns: list[str] | None = None
) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    cat_cols = [c for c in cols_map["categorical"] if not target_columns or c in target_columns]
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]

    if not cat_cols:
        cat_cols = cols_map["categorical"][:2]
    if not num_cols:
        num_cols = cols_map["numerical"][:2]

    if not cat_cols or len(df) == 0:
        return {"comparisons": []}

    cat_col = cat_cols[0]
    comparisons: list[dict[str, Any]] = []

    if num_cols:
        metric_col = num_cols[0]
        grouped = (
            df[[cat_col, metric_col]]
            .dropna(subset=[cat_col])
            .groupby(cat_col, dropna=False)[metric_col]
            .agg(["count", "sum", "mean", "min", "max"])
            .reset_index()
            .sort_values(by="sum", ascending=False)
            .head(15)
        )
        total_sum = float(grouped["sum"].sum()) if len(grouped) > 0 else 0.0
        for _, row in grouped.iterrows():
            row_sum = _safe_num(row["sum"]) or 0.0
            pct = round((row_sum / total_sum) * 100, 2) if total_sum != 0 else 0.0
            comparisons.append(
                {
                    "category_column": cat_col,
                    "category": str(row[cat_col]),
                    "metric_column": metric_col,
                    "count": int(row["count"]),
                    "sum": _safe_num(row["sum"]),
                    "mean": _safe_num(row["mean"]),
                    "min": _safe_num(row["min"]),
                    "max": _safe_num(row["max"]),
                    "share_pct": pct,
                }
            )
    else:
        vc = df[cat_col].dropna().astype(str).value_counts().head(15)
        total_count = int(len(df[cat_col].dropna()))
        for category, count in vc.items():
            comparisons.append(
                {
                    "category_column": cat_col,
                    "category": str(category),
                    "count": int(count),
                    "share_pct": round((int(count) / total_count) * 100, 2) if total_count > 0 else 0.0,
                }
            )

    return {"comparisons": comparisons}


def compute_trends(df: pd.DataFrame, target_columns: list[str] | None = None) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    dt_cols = cols_map["datetime"]
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]
    if not num_cols:
        num_cols = cols_map["numerical"][:1]

    if not dt_cols or not num_cols or len(df) == 0:
        return {"has_time_series": False, "points": []}

    dt_col = dt_cols[0]
    metric_col = num_cols[0]

    temp = df[[dt_col, metric_col]].copy()
    temp[dt_col] = pd.to_datetime(temp[dt_col], errors="coerce")
    temp[metric_col] = pd.to_numeric(temp[metric_col], errors="coerce")
    temp = temp.dropna(subset=[dt_col, metric_col]).sort_values(dt_col)

    if len(temp) < 2:
        return {"has_time_series": False, "points": []}

    temp["period"] = temp[dt_col].dt.strftime("%Y-%m-%d")
    grouped = temp.groupby("period")[metric_col].agg(["sum", "mean", "count"]).reset_index()

    points = [
        {
            "period": row["period"],
            "sum": _safe_num(row["sum"]),
            "mean": _safe_num(row["mean"]),
            "count": int(row["count"]),
        }
        for _, row in grouped.tail(60).iterrows()
    ]

    first_val = points[0]["sum"] or 0.0
    last_val = points[-1]["sum"] or 0.0
    change_pct = round(((last_val - first_val) / abs(first_val)) * 100, 2) if first_val != 0 else None

    return {
        "has_time_series": True,
        "date_column": dt_col,
        "metric_column": metric_col,
        "period_change_pct": change_pct,
        "direction": "upward" if (change_pct or 0) > 0 else "downward" if (change_pct or 0) < 0 else "flat",
        "points": points,
    }


def compute_correlations(df: pd.DataFrame, target_columns: list[str] | None = None) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]
    if len(num_cols) < 2:
        num_cols = cols_map["numerical"]

    if len(num_cols) < 2 or len(df) < 3:
        return {"pairs": []}

    sub = df[num_cols[:8]].apply(pd.to_numeric, errors="coerce")
    corr_matrix = sub.corr(method="pearson")

    pairs: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for col_a in corr_matrix.columns:
        for col_b in corr_matrix.columns:
            if col_a == col_b:
                continue
            pair_key = tuple(sorted((str(col_a), str(col_b))))
            if pair_key in seen:
                continue
            seen.add(pair_key)
            val = _safe_num(corr_matrix.loc[col_a, col_b], decimals=4)
            if val is not None:
                pairs.append(
                    {
                        "column_a": str(col_a),
                        "column_b": str(col_b),
                        "pearson_r": val,
                        "abs_r": round(abs(val), 4),
                    }
                )

    pairs.sort(key=lambda item: item["abs_r"], reverse=True)
    return {"pairs": pairs[:10]}


def compute_outliers(df: pd.DataFrame, target_columns: list[str] | None = None) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]
    if not num_cols:
        num_cols = cols_map["numerical"][:5]

    findings: list[dict[str, Any]] = []
    for col in num_cols:
        s = pd.to_numeric(df[col], errors="coerce").dropna()
        if len(s) < 4:
            continue
        q1 = float(np.percentile(s, 25))
        q3 = float(np.percentile(s, 75))
        iqr = q3 - q1
        lower = q1 - 1.5 * iqr
        upper = q3 + 1.5 * iqr
        outliers = s[(s < lower) | (s > upper)]
        if len(outliers) > 0:
            findings.append(
                {
                    "column": col,
                    "outlier_count": int(len(outliers)),
                    "outlier_pct": round((len(outliers) / len(s)) * 100, 2),
                    "iqr_lower_bound": _safe_num(lower),
                    "iqr_upper_bound": _safe_num(upper),
                    "min_outlier": _safe_num(outliers.min()),
                    "max_outlier": _safe_num(outliers.max()),
                }
            )

    return {"outliers": findings}


def compute_distributions(df: pd.DataFrame, target_columns: list[str] | None = None) -> dict[str, Any]:
    cols_map = _detect_columns(df)
    num_cols = [c for c in cols_map["numerical"] if not target_columns or c in target_columns]
    if not num_cols:
        num_cols = cols_map["numerical"][:3]

    distributions: list[dict[str, Any]] = []
    for col in num_cols[:3]:
        s = pd.to_numeric(df[col], errors="coerce").dropna()
        if len(s) < 2:
            continue
        counts, bin_edges = np.histogram(s, bins=min(10, max(3, int(np.sqrt(len(s))))))
        bins = [
            {
                "range": f"{_safe_num(bin_edges[i], 2)}–{_safe_num(bin_edges[i + 1], 2)}",
                "count": int(counts[i]),
            }
            for i in range(len(counts))
        ]
        distributions.append(
            {
                "column": col,
                "skewness": _safe_num(s.skew()),
                "bins": bins,
            }
        )

    return {"distributions": distributions}


def compute_missing_analysis(df: pd.DataFrame) -> dict[str, Any]:
    total_rows = int(len(df))
    columns_missing = []
    for col in df.columns:
        missing = int(df[col].isna().sum())
        if missing > 0:
            columns_missing.append(
                {
                    "column": str(col),
                    "missing_count": missing,
                    "missing_pct": round((missing / total_rows) * 100, 2) if total_rows > 0 else 0.0,
                }
            )

    columns_missing.sort(key=lambda x: x["missing_count"], reverse=True)
    return {
        "total_missing_cells": int(df.isna().sum().sum()),
        "duplicate_rows": int(df.duplicated().sum()) if total_rows > 0 else 0,
        "columns_with_missing": columns_missing,
    }


def run_controlled_analysis(
    df: pd.DataFrame,
    operations: list[str],
    target_columns: list[str] | None = None,
) -> dict[str, Any]:
    """Execute controlled, deterministic Pandas/NumPy operations (never arbitrary eval/exec)."""
    if len(df) == 0:
        return {
            "empty_dataset": True,
            "summary": {"total_rows": 0, "total_columns": int(len(df.columns)), "numeric_summary": {}},
        }

    results: dict[str, Any] = {"empty_dataset": False}
    op_set = set(operations or ["summary"])

    if "summary" in op_set:
        results["summary"] = compute_summary(df, target_columns)
    if "aggregations" in op_set or "category_comparison" in op_set:
        results["category_comparison"] = compute_aggregations_and_categories(df, target_columns)
    if "trends" in op_set:
        results["trends"] = compute_trends(df, target_columns)
    if "correlations" in op_set:
        results["correlations"] = compute_correlations(df, target_columns)
    if "outliers" in op_set:
        results["outliers"] = compute_outliers(df, target_columns)
    if "distributions" in op_set:
        results["distributions"] = compute_distributions(df, target_columns)
    if "missing_analysis" in op_set:
        results["missing_analysis"] = compute_missing_analysis(df)

    return results

