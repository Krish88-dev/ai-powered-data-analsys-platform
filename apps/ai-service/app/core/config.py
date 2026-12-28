from functools import lru_cache
from pathlib import Path
from typing import Literal
from pydantic_settings import BaseSettings, SettingsConfigDict

_PARENTS = Path(__file__).resolve().parents
_ENV_FILES = [
    str(candidate)
    for candidate in (
        _PARENTS[4] / ".env" if len(_PARENTS) > 4 else None,
        _PARENTS[2] / ".env" if len(_PARENTS) > 2 else None,
    )
    if candidate is not None and candidate.is_file()
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILES or None,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ai_service_name: str = "datalens-ai-service"
    ai_service_version: str = "0.2.0"
    ai_service_host: str = "0.0.0.0"
    ai_service_port: int = 8000
    ai_environment: str = "development"
    ai_cors_origins: str = "http://localhost:5173,http://localhost:4000"

    # Configurable LLM provider (Gemini or OpenAI)
    llm_provider: Literal["gemini", "openai"] = "gemini"
    llm_model: str = "gemini-3.5-flash-lite"
    llm_provider_api_key: str | None = None
    gemini_api_key: str | None = None
    openai_api_key: str | None = None

    # Execution guardrails
    ai_sql_row_limit: int = 500
    ai_query_timeout_seconds: int = 10

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.ai_cors_origins.split(",") if origin.strip()]

    @property
    def resolved_api_key(self) -> str | None:
        raw = None
        if self.llm_provider_api_key:
            raw = self.llm_provider_api_key
        elif self.llm_provider == "gemini" and self.gemini_api_key:
            raw = self.gemini_api_key
        elif self.llm_provider == "openai" and self.openai_api_key:
            raw = self.openai_api_key
        if not raw:
            return None
        cleaned = raw.strip().strip('"').strip("'").strip()
        return cleaned or None


@lru_cache
def get_settings() -> Settings:
    return Settings()
