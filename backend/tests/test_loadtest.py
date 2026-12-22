"""S10 tools: the load test and its fake-user seeder.

The pure parts need nothing. The short run uses the local Docker database and the API
in-process (no network, no chat sockets; a run against the local API covers those).
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import math
import random
from dataclasses import replace

import pytest

from gigssy.loadtest import allowed_target, percentile, report, run_test, verdict, ws_url
from gigssy.seed_load_users import MAX_USERS, load_phone, refuse_production, spread_point
from tests.test_unlocks import _db_ready

needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


@pytest.mark.parametrize(
    ("url", "ok"),
    [
        ("https://api.staging.gigssy.com", True),
        ("https://gigssy-staging.up.railway.app", True),
        ("http://localhost:8090", True),
        ("http://127.0.0.1:8000", True),
        ("https://api.gigssy.com", False),  # production
        ("https://gigssy.up.railway.app", False),
        ("https://example.com", False),
    ],
)
def test_only_staging_or_this_pc(url: str, ok: bool) -> None:
    assert allowed_target(url) is ok


def test_production_never_gets_fake_users() -> None:
    with pytest.raises(SystemExit):
        refuse_production("production")
    refuse_production("staging")
    refuse_production("local")


def test_load_phones_are_one_fixed_range() -> None:
    assert load_phone(1) == "+919000030001"
    assert load_phone(MAX_USERS) == "+919000039999"
    for bad in (0, MAX_USERS + 1):
        with pytest.raises(ValueError):
            load_phone(bad)


def test_points_stay_within_the_spread() -> None:
    rnd = random.Random(1)
    for _ in range(500):
        lat, lng = spread_point(12.9716, 77.5946, 8.0, rnd)
        dy = (lat - 12.9716) * 111.32
        dx = (lng - 77.5946) * 111.32 * math.cos(math.radians(12.9716))
        assert math.hypot(dx, dy) <= 8.01


def test_percentiles_are_nearest_rank() -> None:
    values = [float(v) for v in range(1, 101)]
    assert (percentile(values, 50), percentile(values, 95), percentile(values, 99)) == (
        50.0,
        95.0,
        99.0,
    )
    assert percentile([7.0], 95) == 7.0
    assert math.isnan(percentile([], 95))


def _row(count: int, p95: float, errors: dict[str, int] | None = None) -> dict[str, object]:
    return {"count": count, "errors": errors or {}, "p50_ms": 1.0, "p95_ms": p95,
            "p99_ms": p95, "per_second": 1.0}  # fmt: skip


def test_pass_needs_a_fast_feed_and_no_server_errors() -> None:
    assert verdict({"feed": _row(10, 120.0)}, 300)[0] is True
    assert verdict({"feed": _row(10, 320.0)}, 300)[0] is False
    assert verdict({"feed": _row(10, 120.0), "job": _row(3, 9.0, {"503": 1})}, 300)[0] is False
    assert (
        verdict({"feed": _row(10, 120.0, {"429": 2})}, 300)[0] is True
    )  # the limiter, not a fault
    assert verdict({}, 300)[0] is False
    assert "feed" in report({"feed": _row(10, 120.0)})


def test_chat_address_follows_the_api_address() -> None:
    assert ws_url("https://api.staging.gigssy.com") == "wss://api.staging.gigssy.com/v1/ws"
    assert ws_url("http://localhost:8090") == "ws://localhost:8090/v1/ws"


@needs_db
def test_a_short_run_signs_in_and_uses_the_feed() -> None:
    import httpx

    from gigssy.config import get_settings
    from gigssy.create_account import AccountRefused, write_account
    from gigssy.main import create_app
    from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory

    settings = get_settings()
    password = "Kite@Load2026x"
    engine = create_sync_db_engine(settings.database_url)
    factory = create_sync_session_factory(engine)
    numbers = (9997, 9998, 9999)  # the top of the range, away from a real seed run
    for n in numbers:
        with contextlib.suppress(AccountRefused):  # made by an earlier run, same password
            write_account(
                settings, factory, load_phone(n), f"Load test {n}", None, "app", "BLR", password
            )
    engine.dispose()

    app = create_app(replace(settings, app_env="test", redis_url=""))
    args = argparse.Namespace(
        base_url="http://testserver", users=3, minutes=0.08, sockets=0, signin_per_min=60,
        lat=12.9716, lng=77.5946, spread_km=8.0,
    )  # fmt: skip
    import gigssy.loadtest as lt

    original = lt.load_phone
    lt.load_phone = lambda n: original(numbers[n - 1])  # sign in as the three above
    try:
        summary = asyncio.run(run_test(args, password, transport=httpx.ASGITransport(app=app)))
    finally:
        lt.load_phone = original
    assert summary["sign_in"]["count"] == 3 and not summary["sign_in"]["errors"]
    assert summary["feed"]["count"] >= 3 and not summary["feed"]["errors"]
    assert summary["feed"]["p95_ms"] > 0
