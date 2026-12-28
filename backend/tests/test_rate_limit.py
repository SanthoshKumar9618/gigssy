"""S7: general rate limits. Two API copies share one count; Redis down = requests pass.

Most tests need no database or Redis (an in-memory counter stands in). The real-Redis tests
run when Gigssy's own Redis answers (`docker compose up -d redis`, port 6380); otherwise they skip.
"""

from __future__ import annotations

import asyncio
import os
import uuid
from dataclasses import replace
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.shared import rate_limit
from gigssy.shared.rate_limit import (
    ADDRESS_LOOKUP,
    ADDRESS_SEARCH,
    ANON,
    FEED,
    MAP_AREAS,
    READ,
    SIGN_IN,
    STAFF,
    WRITE,
    MemoryCounter,
    RedisCounter,
    Rule,
    pick_rule,
)

ALICE, BOB = uuid.uuid4(), uuid.uuid4()


class Tokens:
    """Stands in for Identity's verifier: token 'alice' / 'bob' = that user."""

    def verify(self, token: str) -> tuple[uuid.UUID, frozenset[str]]:
        users = {"alice": ALICE, "bob": BOB}
        if token not in users:
            raise ValueError("bad token")
        return users[token], frozenset()


def _app(counter: Any) -> FastAPI:
    app = create_app(replace(get_settings(), app_env="test", redis_url=""))
    app.state.rate_counter = counter
    app.state.token_verifier = Tokens()
    app.state.client_ip_header = "x-real-ip"  # as on Railway
    return app


def _get(client: TestClient, path: str, ip: str = "10.0.0.1", token: str = "") -> Any:
    headers = {"X-Real-IP": ip}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return client.get(path, headers=headers)


@pytest.fixture
def small(monkeypatch: pytest.MonkeyPatch) -> None:
    """Limits of 3 so a test needs only a few requests."""
    for name in ("READ", "ANON", "SIGN_IN"):
        monkeypatch.setattr(rate_limit, name, Rule(getattr(rate_limit, name).name, 3))


# ---------------------------------------------------------------- which limit applies
@pytest.mark.parametrize(
    ("method", "path", "signed_in", "rule"),
    [
        ("GET", "/v1/jobs", True, FEED),
        ("GET", "/v1/jobs/123", True, READ),
        ("GET", "/v1/geocoding/autocomplete", True, ADDRESS_SEARCH),
        ("GET", "/v1/geocoding/reverse", True, ADDRESS_LOOKUP),
        ("GET", "/v1/geocoding/reverse", False, ANON),
        ("GET", "/v1/maps/clusters", True, MAP_AREAS),
        ("POST", "/v1/jobs", True, WRITE),
        ("DELETE", "/v1/blocks/1", True, WRITE),
        ("GET", "/admin/v1/kpis", True, STAFF),
        ("GET", "/v1/jobs", False, ANON),
        ("POST", "/v1/auth/otp/request", False, SIGN_IN),
        ("POST", "/v1/auth/password/login", True, SIGN_IN),  # by IP even with a token
        ("POST", "/v1/auth/refresh", False, ANON),  # token housekeeping, not sign-in
        ("GET", "/healthz", False, None),
        ("GET", "/readyz", True, None),
        ("POST", "/v1/webhooks/razorpay", False, None),  # signed; a 429 would delay unlocks
        ("POST", "/v1/kyc/webhooks/cashfree", False, None),
        ("OPTIONS", "/v1/jobs", False, None),  # CORS preflight
    ],
)
def test_each_request_gets_the_right_limit(
    method: str, path: str, signed_in: bool, rule: Rule | None
) -> None:
    assert pick_rule(method, path, signed_in) == rule


def test_a_person_using_the_app_stays_far_below_the_limits() -> None:
    assert FEED.limit >= 60 and READ.limit >= 120 and WRITE.limit >= 30
    assert ANON.limit >= 600  # carrier NAT: many phones, one address


# ---------------------------------------------------------------- the middleware
@pytest.mark.usefixtures("small")
def test_over_the_limit_is_429_with_retry_after() -> None:
    client = TestClient(_app(MemoryCounter()))
    codes = [_get(client, "/v1/nothing-here", token="alice").status_code for _ in range(3)]
    assert codes == [404, 404, 404]  # counted, then the route answers as usual
    r = _get(client, "/v1/nothing-here", token="alice")
    assert r.status_code == 429
    assert r.headers["content-type"].startswith("application/problem+json")
    assert r.json()["code"] == "RATE_LIMITED"
    assert 1 <= int(r.headers["retry-after"]) <= 60
    assert r.headers.get("x-request-id")  # still logged and traceable (S3)


@pytest.mark.usefixtures("small")
def test_each_user_has_their_own_count_even_behind_one_address() -> None:
    client = TestClient(_app(MemoryCounter()))
    for _ in range(3):
        _get(client, "/v1/nothing-here", token="alice")
    assert _get(client, "/v1/nothing-here", token="alice").status_code == 429
    assert _get(client, "/v1/nothing-here", token="bob").status_code == 404  # same IP


@pytest.mark.usefixtures("small")
def test_without_a_token_the_address_is_counted() -> None:
    client = TestClient(_app(MemoryCounter()))
    for _ in range(3):
        _get(client, "/v1/nothing-here", ip="10.0.0.7")
    assert _get(client, "/v1/nothing-here", ip="10.0.0.7").status_code == 429
    assert _get(client, "/v1/nothing-here", ip="10.0.0.8").status_code == 404
    # A made-up token is not a way around it: it counts as the address.
    assert _get(client, "/v1/nothing-here", ip="10.0.0.7", token="forged").status_code == 429


@pytest.mark.usefixtures("small")
def test_health_checks_are_never_limited() -> None:
    client = TestClient(_app(MemoryCounter()))
    assert all(_get(client, "/healthz").status_code == 200 for _ in range(10))


@pytest.mark.usefixtures("small")
def test_two_api_copies_share_one_count() -> None:
    shared = MemoryCounter()  # stands in for Redis; the real-Redis version is below
    one, two = TestClient(_app(shared)), TestClient(_app(shared))
    assert _get(one, "/v1/nothing-here", token="alice").status_code == 404
    assert _get(two, "/v1/nothing-here", token="alice").status_code == 404
    assert _get(one, "/v1/nothing-here", token="alice").status_code == 404
    assert _get(two, "/v1/nothing-here", token="alice").status_code == 429


class BrokenStore:
    calls = 0

    async def hit(self, key: str, window: int) -> tuple[int, int]:
        BrokenStore.calls += 1
        raise ConnectionError("redis is down")

    async def close(self) -> None:
        return None


@pytest.mark.usefixtures("small")
def test_redis_down_lets_requests_through_and_stops_asking_for_a_while() -> None:
    BrokenStore.calls = 0
    client = TestClient(_app(BrokenStore()))
    assert all(_get(client, "/healthz").status_code == 200 for _ in range(2))
    codes = {_get(client, "/v1/nothing-here", token="alice").status_code for _ in range(10)}
    assert codes == {404}  # never 429, never 500
    assert BrokenStore.calls == 1  # paused after the first error: no timeout per request


def test_no_redis_url_means_no_general_limits() -> None:
    app = create_app(replace(get_settings(), app_env="test", redis_url=""))
    assert app.state.rate_counter is None


def test_memory_windows_end_and_start_again() -> None:
    now = [0.0]
    counter = MemoryCounter(clock=lambda: now[0])

    async def run() -> list[tuple[int, int]]:
        out = [await counter.hit("k", 60), await counter.hit("k", 60)]
        now[0] = 61.0
        out.append(await counter.hit("k", 60))
        return out

    assert asyncio.run(run()) == [(1, 60), (2, 60), (1, 60)]


# ---------------------------------------------------------------- a real Redis
# Gigssy's own Redis from docker-compose.yml (port 6380). Never 6379: on this PC that is
# another project's Redis (`ll-redis`), like Postgres on 5432.
REDIS_URL = os.environ.get("TEST_REDIS_URL") or "redis://localhost:6380/0"


def _redis_up() -> bool:
    try:
        import redis

        return bool(redis.Redis.from_url(REDIS_URL, socket_connect_timeout=0.3).ping())
    except Exception:
        return False


needs_redis = pytest.mark.skipif(not _redis_up(), reason="Gigssy Redis not running (port 6380)")


@needs_redis
def test_two_copies_share_one_count_in_redis() -> None:
    key = f"rl:test:{uuid.uuid4().hex}"

    async def run() -> list[tuple[int, int]]:
        one, two = RedisCounter(REDIS_URL), RedisCounter(REDIS_URL)  # two API copies
        try:
            return [
                await one.hit(key, 60),
                await two.hit(key, 60),
                await one.hit(key, 60),
            ]
        finally:
            await one.close()
            await two.close()

    hits = asyncio.run(run())
    assert [n for n, _ in hits] == [1, 2, 3]
    assert all(55 <= ttl <= 60 for _, ttl in hits)  # one window, ended by Redis' clock


@needs_redis
def test_a_redis_window_ends_by_itself() -> None:
    key = f"rl:test:{uuid.uuid4().hex}"

    async def run() -> tuple[int, int]:
        counter = RedisCounter(REDIS_URL)
        try:
            await counter.hit(key, 1)
            await asyncio.sleep(1.2)
            return await counter.hit(key, 1)
        finally:
            await counter.close()

    assert asyncio.run(run())[0] == 1  # a new window, not 2
