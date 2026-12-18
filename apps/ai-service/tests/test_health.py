from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_root_health():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-request-id")
    body = res.json()
    assert body["success"] is True
    assert body["data"]["service"] == "datalens-ai-service"
    assert body["data"]["status"] == "healthy"


def test_v1_health():
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True
    assert body["data"]["phase"] == "phase-2-ai-intelligence"


def test_capabilities_phase2():
    res = client.get("/api/v1/capabilities")
    assert res.status_code == 200
    body = res.json()
    assert body["success"] is True
    assert body["data"]["ai_execution_enabled"] is True
    assert len(body["data"]["planned_modules"]) >= 3


def test_not_found_envelope():
    res = client.get("/api/v1/does-not-exist")
    assert res.status_code == 404
    body = res.json()
    assert body["success"] is False
    assert body["error"]["code"] == "NOT_FOUND"
