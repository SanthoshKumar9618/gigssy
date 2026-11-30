"""FastAPI app factory, RFC 9457 error handling, version gate, and OpenAPI smoke tests."""

from __future__ import annotations

from dataclasses import replace

import pytest

fastapi = pytest.importorskip("fastapi")
httpx = pytest.importorskip("httpx")
from fastapi.testclient import TestClient  # noqa: E402

from gigssy.config import get_settings  # noqa: E402
from gigssy.main import create_app  # noqa: E402

# Port 1 on localhost refuses connections immediately: a deterministic "database down".
UNREACHABLE_DB = "postgresql+asyncpg://gigssy:gigssy@127.0.0.1:1/gigssy"


def test_healthz_and_meta_endpoints() -> None:
    client = TestClient(create_app())
    assert client.get("/healthz").json()["status"] == "ok"
    meta = client.get("/v1/meta")
    assert meta.status_code == 200
    assert meta.json()["cities"][0]["code"] == "BLR"
    assert len(meta.json()["categories"]) == 7


def test_minimum_app_version_returns_426_upgrade_required() -> None:
    client = TestClient(create_app())
    resp = client.get("/v1/meta", headers={"X-App-Version": "0.9.0"})
    assert resp.status_code == 426
    assert resp.json()["code"] == "UPGRADE_REQUIRED"


def test_readyz_returns_503_when_database_is_unreachable() -> None:
    """Doc 9: /readyz is the Cloud Run startup probe; it must fail when Postgres is down."""
    app = create_app(replace(get_settings(), database_url=UNREACHABLE_DB))
    with TestClient(app) as client:
        resp = client.get("/readyz")
        assert client.get("/healthz").status_code == 200  # process is up regardless
    assert resp.status_code == 503
    assert resp.json() == {"status": "not_ready", "checks": {"database": "unreachable"}}


@pytest.mark.parametrize("error", ["gateway", "breaker"])
def test_payment_outage_returns_503_payment_unavailable(error: str) -> None:
    """Doc 5: GatewayUnavailable / CircuitOpen map to 503 PAYMENT_UNAVAILABLE + Retry-After."""
    from gigssy.modules.payments.domain.models import GatewayUnavailable
    from gigssy.shared.resilience import CircuitOpen

    app = create_app()

    @app.get("/test/payment-outage")
    def outage() -> None:
        raise GatewayUnavailable("razorpay timeout") if error == "gateway" else CircuitOpen()

    resp = TestClient(app, raise_server_exceptions=False).get("/test/payment-outage")
    assert resp.status_code == 503
    assert resp.headers["retry-after"] == "60"
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "PAYMENT_UNAVAILABLE"


def test_openapi_schema_mounts_all_modules_and_admin() -> None:
    app = create_app()
    schema = app.openapi()
    paths = schema["paths"]
    assert "/v1/auth/otp/request" in paths
    assert "/v1/kyc/submissions" in paths
    assert "/v1/jobs" in paths
    assert "/v1/unlocks" in paths
    assert "/v1/conversations" in paths
    assert "/v1/inbox" in paths
    assert "/admin/v1/kyc/queue" in paths
    assert "/admin/v1/kpis" in paths
