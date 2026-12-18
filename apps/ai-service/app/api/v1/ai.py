from __future__ import annotations

import json
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import StreamingResponse

from app.core.exceptions import AppException
from app.schemas.ai import (
    AiAnalyzeResponse,
    AiChatResponse,
    AiGenerateSqlResponse,
    AiInsightsResponse,
    ConversationTurn,
)
from app.schemas.response import ApiResponse
from app.services.ai_workflow import (
    run_ai_chat_workflow,
    run_controlled_python_analyze,
    run_generate_sql_workflow,
    run_insights_generation,
    stream_ai_chat_workflow,
)

router = APIRouter(prefix="/ai", tags=["AI Intelligence"])

MAX_BYTES = 50 * 1024 * 1024


def _parse_history(raw_history: str | None) -> list[ConversationTurn]:
    if not raw_history or not raw_history.strip():
        return []
    try:
        parsed = json.loads(raw_history)
        if not isinstance(parsed, list):
            return []
        return [ConversationTurn.model_validate(item) for item in parsed]
    except Exception as exc:
        raise AppException(
            "Invalid conversation history format.",
            status_code=400,
            code="INVALID_HISTORY",
        ) from exc


def _parse_operations(raw_ops: str | None) -> list[str] | None:
    if not raw_ops or not raw_ops.strip():
        return None
    try:
        parsed = json.loads(raw_ops)
        if isinstance(parsed, list):
            return [str(x) for x in parsed]
    except Exception:
        pass
    return [op.strip() for op in raw_ops.split(",") if op.strip()]


@router.post("/chat", response_model=ApiResponse[AiChatResponse])
async def ai_chat(
    file: UploadFile = File(...),
    question: str = Form(...),
    dataset_name: str = Form("Dataset"),
    history: str | None = Form(None),
    stream: bool = Form(False),
):
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    parsed_history = _parse_history(history)
    filename = file.filename or "dataset.csv"

    if stream:
        return StreamingResponse(
            stream_ai_chat_workflow(
                raw_bytes=raw_bytes,
                filename=filename,
                question=question,
                dataset_name=dataset_name,
                history=parsed_history,
            ),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    result = await run_ai_chat_workflow(
        raw_bytes=raw_bytes,
        filename=filename,
        question=question,
        dataset_name=dataset_name,
        history=parsed_history,
    )
    return ApiResponse(data=result)


@router.post("/analyze", response_model=ApiResponse[AiAnalyzeResponse])
async def ai_analyze(
    file: UploadFile = File(...),
    operations: str | None = Form(None),
    question: str | None = Form(None),
    include_insights: bool = Form(False),
) -> ApiResponse[AiAnalyzeResponse]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    result = await run_controlled_python_analyze(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        operations=_parse_operations(operations),
        question=question,
        include_llm_insights=include_insights,
    )
    return ApiResponse(data=result)


@router.post("/generate-sql", response_model=ApiResponse[AiGenerateSqlResponse])
async def ai_generate_sql(
    file: UploadFile = File(...),
    question: str = Form(...),
    dataset_name: str = Form("Dataset"),
    history: str | None = Form(None),
) -> ApiResponse[AiGenerateSqlResponse]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    result = await run_generate_sql_workflow(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        question=question,
        dataset_name=dataset_name,
        history=_parse_history(history),
    )
    return ApiResponse(data=result)


@router.post("/insights", response_model=ApiResponse[AiInsightsResponse])
async def ai_insights(
    file: UploadFile = File(...),
    question: str = Form("Identify key findings, trends, anomalies, and business recommendations."),
) -> ApiResponse[AiInsightsResponse]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    result = await run_insights_generation(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        question=question,
    )
    return ApiResponse(data=result)

