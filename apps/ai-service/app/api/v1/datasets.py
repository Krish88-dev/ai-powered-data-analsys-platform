from fastapi import APIRouter, File, Form, UploadFile
from app.api.v1.deps import read_validated_upload
from app.schemas.dataset import DatasetPreviewData, DatasetProfileData
from app.schemas.response import ApiResponse
from app.services.dataset_profiler import preview_dataset, profile_dataset

router = APIRouter(prefix="/datasets", tags=["Datasets"])


@router.post("/profile", response_model=ApiResponse[DatasetProfileData])
async def profile_uploaded_dataset(
    file: UploadFile = File(...),
    preview_limit: int = Form(10),
) -> ApiResponse[DatasetProfileData]:
    raw_bytes, filename = await read_validated_upload(file)

    profile = profile_dataset(
        raw_bytes=raw_bytes,
        filename=filename,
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
    raw_bytes, filename = await read_validated_upload(file)

    preview = preview_dataset(
        raw_bytes=raw_bytes,
        filename=filename,
        page=page,
        page_size=page_size,
        search=search,
    )
    return ApiResponse(data=preview)

