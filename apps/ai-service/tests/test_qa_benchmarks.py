from __future__ import annotations

import time
import tracemalloc

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.dataset_profiler import _DF_CACHE, _load_dataframe
from app.services.python_analytics import run_controlled_analysis
from app.services.sql_validator import execute_readonly_sql

client = TestClient(app)


def test_qa_known_answer_math_and_sql_accuracy():
    df = pd.DataFrame(
        {
            "category": ["Hardware", "Hardware", "Software", "Software", "Services", "Services"],
            "units": [10, 20, 5, 15, 2, np.nan],
            "revenue": [1000.0, 2000.0, 500.0, 1500.0, 400.0, 600.0],
        }
    )
    py_analysis = run_controlled_analysis(
        df, operations=["summary", "category_comparison", "missing_analysis"]
    )
    assert py_analysis["summary"]["total_rows"] == 6
    assert py_analysis["missing_analysis"]["total_missing_cells"] == 1
    rev_col = py_analysis["summary"]["numeric_summary"]["revenue"]
    assert rev_col["sum"] == 6000.0
    assert rev_col["mean"] == 1000.0

    sql_res = execute_readonly_sql(
        df,
        'SELECT category, SUM(revenue) AS total_rev FROM dataset GROUP BY category ORDER BY total_rev DESC LIMIT 10',
    )
    by_cat = {r["category"]: r["total_rev"] for r in sql_res.rows}
    assert by_cat == {"Hardware": 3000.0, "Software": 2000.0, "Services": 1000.0}
    print(f"[QA MATH] SQL + Python summary verified exact match (total_rev=6000.0, query_ms={sql_res.execution_time_ms})")


def test_qa_large_dataset_performance_cache_and_memory():
    rng = np.random.default_rng(123)
    n_rows = 50_000
    large_df = pd.DataFrame(
        {
            "order_date": pd.date_range("2024-01-01", periods=n_rows, freq="min").astype(str),
            "region": rng.choice(["North", "South", "East", "West"], size=n_rows),
            "revenue": rng.normal(250.0, 40.0, size=n_rows).round(2),
        }
    )
    csv_bytes = large_df.to_csv(index=False).encode("utf-8")
    _DF_CACHE.clear()

    tracemalloc.start()
    t0 = time.perf_counter()
    df_cold, _ = _load_dataframe(csv_bytes, "large_bench.csv")
    cold_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    df_warm, _ = _load_dataframe(csv_bytes, "large_bench.csv")
    warm_ms = (time.perf_counter() - t1) * 1000.0
    _current_bytes, peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()

    assert len(df_cold) == n_rows
    assert len(df_warm) == n_rows
    assert warm_ms < cold_ms

    sql_res = execute_readonly_sql(
        df_warm,
        "SELECT region, COUNT(*) AS cnt, ROUND(AVG(revenue), 2) AS avg_rev FROM dataset GROUP BY region LIMIT 10",
    )
    assert len(sql_res.rows) == 4
    capped_res = execute_readonly_sql(df_warm, "SELECT * FROM dataset LIMIT 500", max_rows=500)
    assert capped_res.row_count == 500
    print(
        f"[QA PERF 50k rows] cold_parse_ms={cold_ms:.2f}, warm_cache_ms={warm_ms:.2f}, "
        f"duckdb_agg_ms={sql_res.execution_time_ms:.2f}, peak_mem_mb={peak_bytes / (1024 * 1024):.2f}"
    )


def test_qa_anomaly_ground_truth_recall_and_precision():
    rng = np.random.default_rng(99)
    n = 100
    df = pd.DataFrame(
        {
            "metric_a": rng.normal(50.0, 2.0, size=n).round(3),
            "metric_b": rng.normal(10.0, 0.5, size=n).round(3),
        }
    )
    planted = {5, 25, 75}
    for idx in planted:
        df.loc[idx, "metric_a"] = 500.0 + idx
        df.loc[idx, "metric_b"] = 100.0
    csv_bytes = df.to_csv(index=False).encode("utf-8")

    for algo in ("isolation_forest", "lof", "zscore"):
        res = client.post(
            "/api/v1/ml/anomalies",
            files={"file": ("anom_bench.csv", csv_bytes, "text/csv")},
            data={"algorithm": algo, "contamination": "0.03", "z_threshold": "3.0"},
        )
        assert res.status_code == 200
        flagged = {r["row_index"] for r in res.json()["data"]["flagged_records"]}
        tp = len(flagged & planted)
        recall = tp / len(planted)
        precision = tp / len(flagged) if flagged else 0.0
        assert recall == 1.0, f"{algo} missed planted anomalies: {flagged}"
        print(f"[QA ANOMALY] {algo}: flagged={len(flagged)}, recall={recall:.2f}, precision={precision:.2f}")


def test_qa_forecasting_metrics_and_security_spoofed_executables():
    n = 50
    dates = pd.date_range("2025-01-01", periods=n, freq="D").strftime("%Y-%m-%d")
    x = np.arange(n, dtype=float)
    df = pd.DataFrame(
        {
            "date": dates,
            "driver": 10.0 + x,
            "target": 25.0 + 3.0 * (10.0 + x) + np.sin(x / 3.0) * 0.8,
        }
    )
    csv_bytes = df.to_csv(index=False).encode("utf-8")

    for algo in ("linear_regression", "random_forest", "arima"):
        res = client.post(
            "/api/v1/ml/predict",
            files={"file": ("forecast_bench.csv", csv_bytes, "text/csv")},
            data={"target_column": "target", "algorithm": algo, "date_column": "date", "horizon": "5"},
        )
        assert res.status_code == 200
        m = res.json()["data"]["metrics"]
        print(f"[QA FORECAST] {algo}: MAE={m['mae']}, RMSE={m['rmse']}, R2={m['r2']}")

    pe_bytes = b"MZ\x90\x00\x03\x00\x00\x00evil_binary_payload"
    for fname, mime in [("evil.csv", "text/csv"), ("evil.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")]:
        sec_res = client.post(
            "/api/v1/datasets/profile",
            files={"file": (fname, pe_bytes, mime)},
        )
        assert sec_res.status_code == 400
        assert sec_res.json()["error"]["code"] == "INVALID_FILE_CONTENT"
