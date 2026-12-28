"""Maps M7: pace and daily credits shared by all API copies, and what happens without Redis.

The rules live in a Redis script, so those tests need Gigssy's own Redis (`docker compose up -d
redis`, port 6380) and skip without it. The tests for "Redis is down" always run.
"""

from __future__ import annotations

import logging
import os
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.main import create_app
from gigssy.modules.maps.application.use_cases import CallSlots, MapUsage
from gigssy.modules.maps.domain.models import MapsBusy, MapsUnavailable
from gigssy.modules.maps.infra.allowance import REVERSE, ROUTE, SEARCH, ProviderAllowance
from gigssy.modules.maps.infra.graphhopper import GraphHopperGeocoder, GraphHopperRouter
from gigssy.shared.kernel import GeoPoint
from gigssy.shared.resilience import CircuitBreaker
from tests.test_geocoding import MALL
from tests.test_refunds import _db_ready, _user
from tests.test_routes import END, PATH, START

REDIS_URL = os.environ.get("TEST_REDIS_URL") or "redis://localhost:6380/0"
needs_db = pytest.mark.skipif(not _db_ready(), reason="local PostGIS (port 5434) not ready")


def _redis() -> Any:
    try:
        import redis

        client = redis.Redis.from_url(REDIS_URL, socket_connect_timeout=0.3)
        client.ping()
        return client
    except Exception:
        return None


STORE = _redis()
needs_redis = pytest.mark.skipif(STORE is None, reason="Gigssy Redis not running (port 6380)")

type Make = Callable[..., tuple[ProviderAllowance, list[float]]]


@pytest.fixture
def make() -> Iterator[Make]:
    """One API copy per call; all share this test's own day."""
    day = f"test-{uuid.uuid4().hex}"
    STORE.delete("maps:turn")

    def one(per_second: int = 1000, credits: int = 500) -> tuple[ProviderAllowance, list[float]]:
        waits: list[float] = []
        return (
            ProviderAllowance(STORE, per_second, credits, sleep=waits.append, today=lambda: day),
            waits,
        )

    yield one
    STORE.delete("maps:turn", f"maps:day:{day}")


def _http(status: int, body: Any, seen: list[httpx.Request]) -> httpx.Client:
    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(status, json=body)

    return httpx.Client(transport=httpx.MockTransport(handle))


# ---------------------------------------------------------------- credits
@needs_redis
def test_searches_stop_first_and_routes_last(make: Make) -> None:
    one, _ = make(credits=10)  # searches stop at 7.0, lookups at 8.5, routes at 9.5
    two, _ = make(credits=10)  # a second API copy pays from the same day
    for n in range(6):
        (one if n % 2 else two).take(ROUTE)
    for _ in range(3):
        one.take(SEARCH)  # 6.9
    with pytest.raises(MapsBusy, match="used up for today"):
        two.take(SEARCH)
    for _ in range(5):
        two.take(REVERSE)  # 8.4
    with pytest.raises(MapsBusy):
        one.take(REVERSE)
    one.take(ROUTE)  # 9.4
    with pytest.raises(MapsBusy):
        one.take(ROUTE)
    today = two.today()
    assert today is not None and today.credits_used == 9.4  # a refusal costs nothing


@needs_redis
def test_two_copies_never_spend_the_last_credit_twice(make: Make) -> None:
    copies = [make(per_second=1000, credits=20)[0] for _ in range(4)]  # room for 19 routes

    def go(n: int) -> bool:
        try:
            copies[n % 4].take(ROUTE)
            return True
        except MapsBusy:
            return False

    with ThreadPoolExecutor(8) as pool:
        assert sum(pool.map(go, range(60))) == 19


@needs_redis
def test_warns_once_when_the_day_runs_out(make: Make, caplog: pytest.LogCaptureFixture) -> None:
    one, _ = make(credits=10)
    with caplog.at_level(logging.WARNING):
        for _ in range(9):
            one.take(ROUTE)
    assert [r.message for r in caplog.records].count("map_credits_running_out") == 1


# ---------------------------------------------------------------- pace
@needs_redis
def test_calls_queue_and_searches_give_way(make: Make) -> None:
    one, first = make(per_second=1)
    two, second = make(per_second=1)
    one.take(ROUTE)
    assert first == []  # nobody ahead
    two.take(SEARCH)  # typing quickly waits a moment instead of failing
    assert len(second) == 1 and 0.5 < second[0] <= 1.0
    with pytest.raises(MapsBusy):
        one.take(SEARCH)  # about 2 s to wait is too long for a suggestion
    one.take(ROUTE)  # but not for a route
    assert 1.5 < first[0] <= 2.0
    with pytest.raises(MapsBusy):
        two.take(ROUTE)


# ---------------------------------------------------------------- with the provider
@needs_redis
def test_no_credit_means_no_provider_call_and_an_outage_costs_nothing(make: Make) -> None:
    seen: list[httpx.Request] = []
    one, _ = make(credits=1)
    router = GraphHopperRouter("k", http=_http(200, {"paths": [PATH]}, seen), allowance=one)
    with pytest.raises(MapsBusy):
        router.route(START, END)
    assert seen == []

    two, _ = make(credits=500)
    breaker = CircuitBreaker("t", failure_threshold=1)
    down = GraphHopperRouter("k", http=_http(500, {}, seen), breaker=breaker, allowance=two)
    for _ in range(3):
        with pytest.raises(MapsUnavailable):
            down.route(START, END)
    assert len(seen) == 1
    GraphHopperRouter("k", http=_http(200, {"paths": [PATH]}, seen), allowance=two).route(
        START, END
    )
    today = two.today()
    assert today is not None and today.credits_used == 2.0  # the failed try and the good one
    route = next(c for c in today.calls if c.kind == "route")
    assert (route.ok, route.busy, route.failed) == (1, 1, 3)


def test_our_own_limit_never_opens_the_breaker() -> None:
    class Empty(ProviderAllowance):
        def take(self, kind: Any) -> None:
            raise MapsBusy("used up")

    breaker = CircuitBreaker("t", failure_threshold=1)
    router = GraphHopperRouter("k", http=_http(200, {}, []), breaker=breaker, allowance=Empty())
    for _ in range(3):
        with pytest.raises(MapsBusy):
            router.route(START, END)
    assert breaker.failures == 0


# ---------------------------------------------------------------- Redis off or down
class DownRedis:
    def __init__(self) -> None:
        self.calls = 0

    def register_script(self, _lua: str) -> Any:
        return self._fail

    def _fail(self, *_a: Any, **_k: Any) -> Any:
        self.calls += 1
        raise ConnectionError("redis is down")

    pipeline = hgetall = _fail


def test_redis_down_lets_calls_pass_and_is_left_alone_for_a_while() -> None:
    now = [0.0]
    store = DownRedis()
    allowance = ProviderAllowance(store, clock=lambda: now[0])
    seen: list[httpx.Request] = []
    geocoder = GraphHopperGeocoder(
        "k", http=_http(200, {"hits": [MALL]}, seen), allowance=allowance
    )
    for _ in range(3):
        assert geocoder.search("forum mall", None, 5)
    assert (len(seen), store.calls) == (3, 1)
    assert allowance.today() is None  # "not counted", never a zero
    now[0] = 31.0
    geocoder.search("forum mall", None, 5)
    assert store.calls == 2


def test_a_full_slot_is_counted_as_refused() -> None:
    refused: list[str] = []
    usage = MapUsage(refused=refused.append)
    slots = CallSlots(size=1, wait_seconds=0.01)
    with pytest.raises(MapsBusy):
        slots.run(lambda: slots.run(lambda: None, on_full=lambda: usage.refused("route")))
    assert refused == ["route"]


# ---------------------------------------------------------------- answers kept on our server
class DictCache:
    def __init__(self) -> None:
        self.data: dict[str, Any] = {}

    def get(self, key: str) -> Any:
        return self.data.get(key)

    def set(self, key: str, value: Any, ttl: int) -> None:
        self.data[key] = value


@pytest.mark.parametrize(("ttl", "vendor_calls"), [(0, 2), (600, 1)])
def test_answers_are_kept_only_when_switched_on(ttl: int, vendor_calls: int) -> None:
    seen: list[httpx.Request] = []
    cache: Any = DictCache()
    geocoder = GraphHopperGeocoder(
        "k", http=_http(200, {"hits": [MALL]}, seen), cache=cache, cache_ttl=ttl
    )
    first = geocoder.search("forum mall", None, 5)
    assert geocoder.search("forum mall", None, 5) == first
    assert len(seen) == vendor_calls
    assert len(cache.data) == (1 if ttl else 0)
    assert not any("forum" in key for key in cache.data)
    geocoder.reverse(GeoPoint(12.9, 77.6))  # its own key, not the search's
    assert len(seen) == vendor_calls + 1


def test_the_cache_is_off_unless_set(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MAP_PROVIDER_CACHE_TTL", raising=False)
    assert get_settings.__wrapped__().map_provider_cache_ttl == 0
    monkeypatch.setenv("MAP_PROVIDER_CACHE_TTL", "0")
    assert get_settings.__wrapped__().map_provider_cache_ttl == 0
    monkeypatch.setenv("MAP_PROVIDER_CACHE_TTL", "ten")
    with pytest.raises(ValueError, match="MAP_PROVIDER_CACHE_TTL"):
        get_settings.__wrapped__()


# ---------------------------------------------------------------- the admin console
@needs_db
def test_only_staff_see_the_usage() -> None:
    with TestClient(create_app(replace(get_settings(), app_env="test", redis_url=""))) as client:
        user, staff = _user(client, "Someone"), _user(client, "Map Staff", "reviewer")
        url = "/admin/v1/maps/usage"
        assert client.get(url).status_code == 401
        assert client.get(url, headers=user["auth"]).status_code == 403
        body = client.get(url, headers=staff["auth"]).json()
        assert (body["counted"], body["credits_used"], body["calls"]) == (False, None, [])
