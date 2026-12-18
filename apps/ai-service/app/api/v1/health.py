import sys
from fastapi import APIRouter
from app.core.config import get_settings
from app.schemas.response import ApiResponse, CapabilitiesData, HealthData

router = APIRouter()


def build_health_payload() -> ApiResponse[HealthData]:
    settings = get_settings()
    return ApiResponse(
        data=HealthData(
            service=settings.ai_service_name,
            version=settings.ai_service_version,
            status="healthy",
            environment=settings.ai_environment,
            python_version=f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            phase="phase-2-ai-intelligence",
        )
    )


@router.get("/health", response_model=ApiResponse[HealthData], tags=["Health"])
async def health_check() -> ApiResponse[HealthData]:
    return build_health_payload()


@router.get("/capabilities", response_model=ApiResponse[CapabilitiesData], tags=["System"])
async def service_capabilities() -> ApiResponse[CapabilitiesData]:
    settings = get_settings()
    return ApiResponse(
        data=CapabilitiesData(
            phase="phase-2-ai-intelligence",
            ai_execution_enabled=True,
            llm_configured=bool(settings.resolved_api_key),
            llm_provider=settings.llm_provider,
            llm_model=settings.llm_model,
            planned_modules=[
                {
                    "id": "nl-to-analytics",
                    "name": "Text-to-SQL & LangGraph Orchestrator",
                    "status": "active",
                },
                {
                    "id": "automated-eda",
                    "name": "Pandas & NumPy Statistical Engine",
                    "status": "active",
                },
                {
                    "id": "anomaly-detection",
                    "name": "Outlier & AI Insights Generator",
                    "status": "active",
                },
            ],
        )
    )
