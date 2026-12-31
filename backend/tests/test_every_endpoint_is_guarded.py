"""Every endpoint of the API, taken from the app itself: a new one can't be left open by mistake.

No database: a guard has to answer before anything is read. An endpoint that should be public
must be written down in ``PUBLIC``, with a reason.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import replace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.modules.identity.infra.adapters import JwtAccessTokens
from tests.test_auth_security import NO_DB

PUBLIC = {
    "GET /healthz",  # the host asks whether the process lives
    "GET /readyz",
    "GET /v1/meta",  # categories, cities, prices: the website and the first screen
    "POST /v1/account/deletion-request",  # from the website, with a code sent to the person
    "POST /v1/kyc/webhooks/{provider}",  # the ID company: checked by its signature
}
PUBLIC_PREFIXES = (
    "/v1/auth/",  # signing in is what gives the token
    "/v1/webhooks/",  # the payment company: checked by its signature
    "/v1/dev-storage/",  # local development only: a signed, short-lived link
    "/v1/maps/style",
)

APP = create_app(replace(get_settings(), app_env="test", database_url=NO_DB))


def _endpoints() -> list[tuple[str, str]]:
    return [
        (method.upper(), path)
        for path, methods in APP.openapi()["paths"].items()
        for method in methods
    ]


ENDPOINTS = _endpoints()
STAFF = [e for e in ENDPOINTS if e[1].startswith("/admin/")]
PRIVATE = [
    e for e in ENDPOINTS if f"{e[0]} {e[1]}" not in PUBLIC and not e[1].startswith(PUBLIC_PREFIXES)
]


@pytest.fixture(scope="module")
def client() -> Any:
    with TestClient(APP, raise_server_exceptions=False) as c:
        yield c


def _call(client: Any, method: str, path: str, headers: dict[str, str]) -> Any:
    return client.request(method, re.sub(r"\{\w+\}", str(uuid.uuid4()), path), headers=headers)


def test_there_is_something_to_check() -> None:
    assert len(STAFF) >= 99 and len(PRIVATE) > 150


def test_nothing_private_answers_without_a_token(client: Any) -> None:
    open_ = [
        f"{m} {p}: {r.status_code}"
        for m, p in PRIVATE
        if (r := _call(client, m, p, {})).status_code != 401
    ]
    assert open_ == []


def test_no_staff_endpoint_answers_an_app_user(client: Any) -> None:
    token = JwtAccessTokens(get_settings().jwt_secret).issue(
        uuid.uuid4(), frozenset({"client", "freelancer"})
    )
    headers = {"Authorization": f"Bearer {token}"}
    open_ = [
        f"{m} {p}: {r.status_code}"
        for m, p in STAFF
        if (r := _call(client, m, p, headers)).status_code != 403
    ]
    assert open_ == []
