from __future__ import annotations

from fastapi import UploadFile

from app.core.exceptions import AppException

MAX_UPLOAD_BYTES = 50 * 1024 * 1024


async def read_validated_upload(file: UploadFile) -> tuple[bytes, str]:
    """Read uploaded dataset bytes once and enforce the global size guardrail."""
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise AppException(
            "Dataset exceeds maximum processing size.",
            status_code=413,
            code="FILE_TOO_LARGE",
        )
    return raw_bytes, file.filename or "dataset.csv"

