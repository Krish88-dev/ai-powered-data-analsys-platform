from datetime import datetime, timezone
from typing import Generic, TypeVar
from pydantic import BaseModel, Field

T = TypeVar("T")


class ApiResponse(BaseModel, Generic[T]):
    success: bool = True
    data: T
    meta: dict | None = None
    timestamp: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat())


class HealthData(BaseModel):
    service: str
    version: str
    status: str
    environment: str
    python_version: str
    phase: str


class CapabilitiesData(BaseModel):
    phase: str
    ai_execution_enabled: bool
    llm_configured: bool
    llm_provider: str = "gemini"
    llm_model: str = "gemini-2.5-flash"
    planned_modules: list[dict[str, str]]

