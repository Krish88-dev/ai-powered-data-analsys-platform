from __future__ import annotations

import json
from abc import ABC, abstractmethod
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.exceptions import AppException


class BaseLLMProvider(ABC):
    @abstractmethod
    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> dict[str, Any]:
        """Generate a structured JSON response from the LLM."""


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(cleaned[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass

    raise AppException(
        "LLM returned invalid JSON output that failed schema validation.",
        status_code=502,
        code="LLM_INVALID_OUTPUT",
    )


def _extract_provider_error_detail(res: httpx.Response) -> str:
    try:
        err_json = res.json()
        if isinstance(err_json, dict):
            err_obj = err_json.get("error")
            if isinstance(err_obj, dict) and isinstance(err_obj.get("message"), str):
                return err_obj["message"]
    except Exception:
        pass
    return "Verify LLM_PROVIDER_API_KEY and LLM_MODEL in .env."


class GeminiProvider(BaseLLMProvider):
    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> dict[str, Any]:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self._model}:generateContent"
        payload = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": temperature,
                "responseMimeType": "application/json",
            },
        }

        async with httpx.AsyncClient(timeout=30.0) as client:
            try:
                res = await client.post(
                    url,
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": self._api_key,
                    },
                    json=payload,
                )
                if res.status_code == 404 and self._model == "gemini-2.5-flash":
                    fallback_url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
                    res = await client.post(
                        fallback_url,
                        headers={
                            "Content-Type": "application/json",
                            "x-goog-api-key": self._api_key,
                        },
                        json=payload,
                    )
            except httpx.HTTPError as exc:
                raise AppException(
                    "Unable to reach Gemini API provider.",
                    status_code=503,
                    code="LLM_PROVIDER_UNREACHABLE",
                ) from exc

        if res.status_code >= 400:
            detail = _extract_provider_error_detail(res)
            raise AppException(
                f"Gemini API error (HTTP {res.status_code}): {detail}",
                status_code=502 if res.status_code >= 500 else 400,
                code="LLM_PROVIDER_ERROR",
            )

        data = res.json()
        candidates = data.get("candidates") or []
        if not candidates:
            raise AppException("Gemini API returned no candidates.", status_code=502, code="LLM_EMPTY_RESPONSE")

        parts = candidates[0].get("content", {}).get("parts") or []
        text = "".join(part.get("text", "") for part in parts)
        return _extract_json_object(text)


class OpenAIProvider(BaseLLMProvider):
    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    async def generate_json(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> dict[str, Any]:
        url = "https://api.openai.com/v1/chat/completions"
        payload = {
            "model": self._model,
            "temperature": temperature,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }

        async with httpx.AsyncClient(timeout=30.0) as client:
            try:
                res = await client.post(
                    url,
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {self._api_key}",
                    },
                    json=payload,
                )
            except httpx.HTTPError as exc:
                raise AppException(
                    "Unable to reach OpenAI API provider.",
                    status_code=503,
                    code="LLM_PROVIDER_UNREACHABLE",
                ) from exc

        if res.status_code >= 400:
            detail = _extract_provider_error_detail(res)
            raise AppException(
                f"OpenAI API error (HTTP {res.status_code}): {detail}",
                status_code=502 if res.status_code >= 500 else 400,
                code="LLM_PROVIDER_ERROR",
            )

        data = res.json()
        choices = data.get("choices") or []
        if not choices:
            raise AppException("OpenAI API returned no choices.", status_code=502, code="LLM_EMPTY_RESPONSE")

        text = choices[0].get("message", {}).get("content", "")
        return _extract_json_object(text)


_provider_override: BaseLLMProvider | None = None


def set_llm_provider_override(provider: BaseLLMProvider | None) -> None:
    """Allow dependency injection in automated test suites."""
    global _provider_override
    _provider_override = provider


def get_llm_provider() -> BaseLLMProvider:
    if _provider_override is not None:
        return _provider_override

    settings = get_settings()
    api_key = settings.resolved_api_key
    if not api_key:
        raise AppException(
            f"LLM provider '{settings.llm_provider}' is not configured. Set LLM_PROVIDER_API_KEY in your .env file to enable natural-language AI queries.",
            status_code=503,
            code="LLM_NOT_CONFIGURED",
        )

    if settings.llm_provider == "openai":
        if api_key.startswith("AIza"):
            raise AppException(
                "Detected a Google Gemini key (AIza...) while LLM_PROVIDER=openai. Set LLM_PROVIDER=gemini and LLM_MODEL=gemini-3.5-flash-lite in .env.",
                status_code=400,
                code="LLM_PROVIDER_MISMATCH",
            )
        model = settings.llm_model if "gpt" in settings.llm_model or "o" in settings.llm_model else "gpt-4o-mini"
        return OpenAIProvider(api_key=api_key, model=model)

    if api_key.startswith("sk-"):
        raise AppException(
            "Detected an OpenAI key (sk-...) while LLM_PROVIDER=gemini. Set LLM_PROVIDER=openai and LLM_MODEL=gpt-4o-mini in .env.",
            status_code=400,
            code="LLM_PROVIDER_MISMATCH",
        )

    return GeminiProvider(api_key=api_key, model=settings.llm_model)

