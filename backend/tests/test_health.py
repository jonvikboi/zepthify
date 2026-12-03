"""Integration tests for Zepthify FastAPI health endpoint."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_api_v1_health_returns_ok() -> None:
    with TestClient(app) as client:
        response = client.get("/api/v1/health")

    assert response.status_code == 200
    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "zepthify-backend"
    assert payload["version"] == "0.1.0"
    assert "runtime" in payload
    assert payload["runtime"]["python_version"].startswith("3.11.")
