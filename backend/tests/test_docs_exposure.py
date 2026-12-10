"""API docs (Swagger UI, ReDoc, OpenAPI JSON) only in local/test (10 Dec 2026 audit).

In staging and production they would hand anyone a map of every route, the admin API too.
"""

from __future__ import annotations

from dataclasses import replace

from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app, docs_urls


def test_docs_are_off_outside_local_and_test() -> None:
    for env in ("staging", "production"):
        assert docs_urls(replace(get_settings(), app_env=env)) == {
            "docs_url": None,
            "redoc_url": None,
            "openapi_url": None,
        }


def test_docs_are_served_locally() -> None:
    cfg = replace(get_settings(), app_env="local")
    assert docs_urls(cfg)["openapi_url"] == "/openapi.json"
    with TestClient(create_app(cfg)) as client:
        assert client.get("/openapi.json").status_code == 200
        assert client.get("/docs").status_code == 200
