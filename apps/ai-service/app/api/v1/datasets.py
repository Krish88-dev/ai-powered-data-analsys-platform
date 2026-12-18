from fastapi import APIRouter, File, Form, UploadFile
from app.core.exceptions import AppException
from app.schemas.dataset import DatasetPreviewData, DatasetProfileData
from app.schemas.response import ApiResponse
from app.services.dataset_profiler import preview_dataset, profile_dataset

router = APIRouter(prefix="/datasets", tags=["Datasets"])

MAX_BYTES = 50 * 1024 * 1024


@router.post("/profile", response_model=ApiResponse[DatasetProfileData])
async def profile_uploaded_dataset(
    file: UploadFile = File(...),
    preview_limit: int = Form(10),
) -> ApiResponse[DatasetProfileData]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    profile = profile_dataset(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        preview_limit=preview_limit,
    )
    return ApiResponse(data=profile)


@router.post("/preview", response_model=ApiResponse[DatasetPreviewData])
async def preview_uploaded_dataset(
    file: UploadFile = File(...),
    page: int = Form(1),
    page_size: int = Form(25),
    search: str | None = Form(None),
) -> ApiResponse[DatasetPreviewData]:
    raw_bytes = await file.read()
    if len(raw_bytes) > MAX_BYTES:
        raise AppException("Dataset exceeds maximum processing size.", status_code=413, code="FILE_TOO_LARGE")

    preview = preview_dataset(
        raw_bytes=raw_bytes,
        filename=file.filename or "dataset.csv",
        page=page,
        page_size=page_size,
        search=search,
    )
    return ApiResponse(data=preview)

