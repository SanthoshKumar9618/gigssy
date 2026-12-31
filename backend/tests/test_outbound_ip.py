"""TEMPORARY endpoint GET /internal/diagnostics/outbound-ip (29 Dec 2026). No real network and no
database: api.ipify.org is a mock transport, and a token is just a role name."""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import Callable
from dataclasses import replace

import httpx
import pytest
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.modules.admin.api import diagnostics_router
from gigssy.modules.admin.infra.outbound_ip import (
    IP_ECHO_URL,
    OutboundIpUnavailable,
    read_outbound_ip,
)
from gigssy.shared.kernel import Unauthorized

URL = "/internal/diagnostics/outbound-ip"
IP = "203.0.113.7"  # RFC 5737: a documentation address, never real

type Answer = Callable[[httpx.Request], httpx.Response]


class _Tokens:
    """Stands in for Identity's verifier: the token is the role."""

    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]:
        roles = {
            "admin": {"admin", "reviewer"},
            "reviewer": {"reviewer"},
            "worker": {"worker"},
        }
        if token not in roles:
            raise Unauthorized("invalid token")
        return uuid.uuid4(), frozenset(roles[token])

    def session_id(self, token: str) -> uuid.UUID | None:
        return None


@pytest.fixture
def calls(monkeypatch: pytest.MonkeyPatch) -> list[httpx.Request]:
    """Answers with IP; returns what was asked."""
    seen: list[httpx.Request] = []
    _answer_with(monkeypatch, lambda _r: httpx.Response(200, text=IP), seen)
    return seen


def _answer_with(
    monkeypatch: pytest.MonkeyPatch, answer: Answer, seen: list[httpx.Request] | None = None
) -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        return answer(request)

    async def read() -> str:
        return await read_outbound_ip(httpx.MockTransport(handle))

    monkeypatch.setattr(diagnostics_router, "read_outbound_ip", read)


def _get(token: str | None) -> httpx.Response:
    app = create_app(replace(get_settings(), app_env="test"))
    app.state.token_verifier = _Tokens()
    app.state.staff_roles = lambda _user: frozenset({"admin", "reviewer"})
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return TestClient(app).get(URL, headers=headers)


def test_an_admin_sees_the_ip_and_it_is_logged(
    calls: list[httpx.Request], caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger="gigssy"):
        r = _get("admin")
    assert (r.status_code, r.json()) == (200, {"success": True, "outbound_ip": IP})
    assert [str(c.url).rstrip("/") for c in calls] == [IP_ECHO_URL]
    line = next(x for x in caplog.records if x.message == "outbound_ip")
    assert vars(line)["outbound_ip"] == IP


@pytest.mark.parametrize(
    ("token", "status"), [(None, 401), ("forged", 401), ("worker", 403), ("reviewer", 403)]
)
def test_nobody_else_gets_in_and_nothing_is_asked(
    calls: list[httpx.Request], token: str | None, status: int
) -> None:
    r = _get(token)
    assert r.status_code == status
    assert IP not in r.text and calls == []


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow", request=request)


def _refused(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("no route", request=request)


@pytest.mark.parametrize(
    "answer",
    [
        _timeout,
        _refused,
        lambda _r: httpx.Response(500, text="oops"),
        lambda _r: httpx.Response(429),
        lambda _r: httpx.Response(200, text="<html>not an ip</html>"),
        lambda _r: httpx.Response(200, text=""),
    ],
)
def test_a_bad_answer_is_a_clean_503(monkeypatch: pytest.MonkeyPatch, answer: Answer) -> None:
    _answer_with(monkeypatch, answer)
    r = _get("admin")
    assert (r.status_code, r.json()["code"]) == (503, "OUTBOUND_IP_UNAVAILABLE")
    assert "html" not in r.text


async def test_reads_the_address_without_the_line_end() -> None:
    ok = httpx.MockTransport(lambda _r: httpx.Response(200, text=f"{IP}\n"))
    assert await read_outbound_ip(ok) == IP
    with pytest.raises(OutboundIpUnavailable):
        await read_outbound_ip(httpx.MockTransport(_timeout))


def test_it_is_not_in_the_public_contract() -> None:
    assert URL not in json.dumps(create_app().openapi())
