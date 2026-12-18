from __future__ import annotations

import json
from fastapi import APIRouter, File, Form, Response, UploadFile

from app.core.exceptions import AppException
from app.schemas.ml import (
    AnomalyAlgorithm,
    AnomalyDetectionData,
    ForecastAlgorithm,
    MultiAgentRunData,
    PredictiveAnalyticsData,
)
from app.schemas.response import ApiResponse
from app.services.anomaly_detector import detect_anomalies
from app.services.dataset_profiler import _load_dataframe
from app.services.multi_agent import run_multi_agent_workflow
from app.services.pdf_report_generator import generate_pdf_report_bytes
from app.services.predictive_engine import run_predictive_forecast

router = APIRouter(tags=["Phase 3 ML, Multi-Agent & Reports"])

MAX_BYTES = 50 * 1024 * 1024


@router.post("/ml/anomalies", response_model=ApiResponse[AnomalyDetectionData])
async def run_anomaly_detection(
    file: UploadFile = File(...),
    algorithm: AnomalyAlgorithm = Form("isolation_forest"),
    contamination: float = Form(0.05),
    z_threshold: float = Form(3.0),
    feature_columns: str | None = Form(None),
) -> ApiResponse[AnomalyDetectionData]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum size.", status_code=413, code="FILE_TOO_LARGE")

    df, _ = _load_dataframe(raw_bytes, file.filename or "dataset.csv")
    cols = json.loads(feature_columns) if feature_columns else None
    result = detect_anomalies(
        df=df,
        algorithm=algorithm,
        contamination=contamination,
        z_threshold=z_threshold,
        feature_columns=cols,
    )
    return ApiResponse(data=result)


@router.post("/ml/predict", response_model=ApiResponse[PredictiveAnalyticsData])
async def run_predictive_modeling(
    file: UploadFile = File(...),
    target_column: str = Form(...),
    algorithm: ForecastAlgorithm = Form("random_forest"),
    feature_columns: str | None = Form(None),
    date_column: str | None = Form(None),
    horizon: int = Form(10),
    test_ratio: float = Form(0.2),
) -> ApiResponse[PredictiveAnalyticsData]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum size.", status_code=413, code="FILE_TOO_LARGE")

    df, _ = _load_dataframe(raw_bytes, file.filename or "dataset.csv")
    cols = json.loads(feature_columns) if feature_columns else None
    result = run_predictive_forecast(
        df=df,
        target_column=target_column,
        algorithm=algorithm,
        feature_columns=cols,
        date_column=date_column or None,
        horizon=horizon,
        test_ratio=test_ratio,
    )
    return ApiResponse(data=result)


@router.post("/multi-agent/run", response_model=ApiResponse[MultiAgentRunData])
async def run_multi_agent(
    file: UploadFile = File(...),
    task: str = Form(...),
    dataset_name: str = Form("Dataset"),
    target_column: str | None = Form(None),
    anomaly_algorithm: AnomalyAlgorithm = Form("isolation_forest"),
    forecast_algorithm: ForecastAlgorithm = Form("random_forest"),
    require_approval: bool = Form(False),
    approved: bool = Form(False),
) -> ApiResponse[MultiAgentRunData]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum size.", status_code=413, code="FILE_TOO_LARGE")

    result = await run_multi_agent_workflow(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        task=task,
        dataset_name=dataset_name,
        target_column=target_column or None,
        anomaly_algorithm=anomaly_algorithm,
        forecast_algorithm=forecast_algorithm,
        require_approval=require_approval,
        approved=approved,
    )
    return ApiResponse(data=result)


@router.post("/reports/pdf")
async def generate_pdf_report(
    file: UploadFile = File(...),
    dataset_name: str = Form("Dataset"),
    report_title: str | None = Form(None),
    target_column: str | None = Form(None),
    ai_insights: str | None = Form(None),
) -> Response:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum size.", status_code=413, code="FILE_TOO_LARGE")

    parsed_insights = json.loads(ai_insights) if ai_insights else None
    pdf_bytes, metadata = generate_pdf_report_bytes(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        dataset_name=dataset_name,
        report_title=report_title or None,
        target_column=target_column or None,
        ai_insights=parsed_insights,
    )

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "X-Report-Metadata": json.dumps(metadata),
            "Content-Disposition": 'attachment; filename="datalens-report.pdf"',
        },
    )

