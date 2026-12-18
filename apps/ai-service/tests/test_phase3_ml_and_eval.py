from __future__ import annotations

import io
import json

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _make_anomaly_csv() -> bytes:
    rng = np.random.default_rng(7)
    n = 60
    df = pd.DataFrame(
        {
            "order_id": np.arange(1, n + 1),
            "amount": rng.normal(100.0, 10.0, size=n).round(2),
            "quantity": rng.normal(5.0, 1.0, size=n).round(2),
        }
    )
    # Plant 2 clear extreme outliers
    df.loc[10, "amount"] = 950.0
    df.loc[45, "amount"] = 1200.0
    df.loc[45, "quantity"] = 45.0
    return df.to_csv(index=False).encode("utf-8")


def _make_timeseries_csv(n: int = 40) -> bytes:
    dates = pd.date_range("2025-01-01", periods=n, freq="D").strftime("%Y-%m-%d")
    x = np.arange(n, dtype=float)
    df = pd.DataFrame(
        {
            "date": dates,
            "marketing_spend": (50 + x * 2.0).round(2),
            "revenue": (10.0 + 2.5 * (50 + x * 2.0) + np.sin(x / 2.0) * 1.5).round(2),
        }
    )
    return df.to_csv(index=False).encode("utf-8")


def test_anomaly_detection_isolation_forest_lof_and_zscore():
    csv_bytes = _make_anomaly_csv()
    for algo in ("isolation_forest", "lof", "zscore"):
        res = client.post(
            "/api/v1/ml/anomalies",
            files={"file": ("orders.csv", csv_bytes, "text/csv")},
            data={"algorithm": algo, "contamination": "0.05", "z_threshold": "3.0"},
        )
        assert res.status_code == 200
        data = res.json()["data"]
        assert data["algorithm"] == algo
        assert data["anomaly_count"] >= 2
        flagged_indices = {r["row_index"] for r in data["flagged_records"]}
        assert 45 in flagged_indices
        assert 10 in flagged_indices
        top_flagged = data["flagged_records"][0]
        assert len(top_flagged["affected_columns"]) >= 1
        assert "σ" in top_flagged["explanation"]
        assert data["chart_config"]["chart_type"] == "bar"


def test_predictive_analytics_linear_rf_and_arima():
    csv_bytes = _make_timeseries_csv(45)

    # 1. Linear Regression
    lin_res = client.post(
        "/api/v1/ml/predict",
        files={"file": ("ts.csv", csv_bytes, "text/csv")},
        data={
            "target_column": "revenue",
            "algorithm": "linear_regression",
            "date_column": "date",
            "horizon": "5",
        },
    )
    assert lin_res.status_code == 200
    lin = lin_res.json()["data"]
    assert lin["metrics"]["r2"] >= 0.98
    assert lin["metrics"]["mae"] < 3.0
    assert len(lin["future_forecast"]) == 5
    assert lin["future_forecast"][0]["lower_ci"] < lin["future_forecast"][0]["predicted"]
    assert lin["chart_config"]["chart_type"] == "line"

    # 2. Random Forest Regression
    rf_res = client.post(
        "/api/v1/ml/predict",
        files={"file": ("ts.csv", csv_bytes, "text/csv")},
        data={
            "target_column": "revenue",
            "algorithm": "random_forest",
            "horizon": "4",
        },
    )
    assert rf_res.status_code == 200
    rf = rf_res.json()["data"]
    assert rf["train_size"] > rf["test_size"]
    assert len(rf["future_forecast"]) == 4
    assert len(rf["feature_importances"]) >= 1

    # 3. ARIMA Time-Series Forecast
    arima_res = client.post(
        "/api/v1/ml/predict",
        files={"file": ("ts.csv", csv_bytes, "text/csv")},
        data={
            "target_column": "revenue",
            "algorithm": "arima",
            "date_column": "date",
            "horizon": "6",
        },
    )
    assert arima_res.status_code == 200
    arima = arima_res.json()["data"]
    assert len(arima["future_forecast"]) == 6
    assert arima["future_forecast"][0]["lower_ci"] <= arima["future_forecast"][0]["predicted"]
    assert arima["future_forecast"][0]["upper_ci"] >= arima["future_forecast"][0]["predicted"]


def test_pdf_report_generation_returns_valid_pdf():
    csv_bytes = _make_timeseries_csv(30)
    res = client.post(
        "/api/v1/reports/pdf",
        files={"file": ("quarterly.csv", csv_bytes, "text/csv")},
        data={"dataset_name": "Quarterly Revenue", "target_column": "revenue"},
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.content.startswith(b"%PDF-")
    meta = json.loads(res.headers["x-report-metadata"])
    assert meta["statistics"]["total_records"] == 30
    assert meta["prediction_metrics"] is not None


def test_multi_agent_routing_approval_and_error_recovery():
    csv_bytes = _make_timeseries_csv(35)

    # 1. Human-in-the-loop approval gate pauses consequential report generation
    paused_res = client.post(
        "/api/v1/multi-agent/run",
        files={"file": ("ts.csv", csv_bytes, "text/csv")},
        data={
            "task": "Detect anomalies, forecast revenue, and prepare an executive PDF report",
            "dataset_name": "Revenue TS",
            "require_approval": "true",
            "approved": "false",
        },
    )
    assert paused_res.status_code == 200
    paused = paused_res.json()["data"]
    assert paused["requires_approval"] is True
    assert "approval" in paused["answer"].lower()

    # 2. Approved execution runs Supervisor -> DataAnalyst -> ML -> Visualization -> Report
    run_res = client.post(
        "/api/v1/multi-agent/run",
        files={"file": ("ts.csv", csv_bytes, "text/csv")},
        data={
            "task": "Detect anomalies, forecast revenue, and prepare an executive PDF report",
            "dataset_name": "Revenue TS",
            "target_column": "revenue",
            "require_approval": "true",
            "approved": "true",
        },
    )
    assert run_res.status_code == 200
    ran = run_res.json()["data"]
    assert ran["requires_approval"] is False
    assert "data_analyst" in ran["route_taken"]
    assert "ml_agent" in ran["route_taken"]
    assert "visualization_agent" in ran["route_taken"]
    assert "report_agent" in ran["route_taken"]
    assert ran["prediction_result"] is not None
    assert ran["report_summary"]["ready_for_pdf"] is True
    assert len(ran["agent_trace"]) >= 5

    # 3. Error recovery when ML agent receives text-only dataset
    text_csv = b"city,tier\nNYC,Gold\nLA,Silver\nSF,Gold\nAustin,Bronze\nMiami,Silver\n"
    rec_res = client.post(
        "/api/v1/multi-agent/run",
        files={"file": ("cities.csv", text_csv, "text/csv")},
        data={"task": "Detect anomalies in cities"},
    )
    assert rec_res.status_code == 200
    rec = rec_res.json()["data"]
    assert len(rec["errors_recovered"]) >= 1

