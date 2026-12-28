"""S9: safe retries. Same Idempotency-Key twice = one gig, one alert (D12); webhooks never block
the event loop (D9); Razorpay calls have a timeout and a circuit breaker (D13).

The gig tests use the local Docker database; the rest need nothing.
"""

from __future__ import annotations

import asyncio
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from gigssy.modules.payments.domain.models import GatewayUnavailable, RazorpayGateway
from gigssy.shared.idempotency import InMemoryRequestKeys, KeyReused, request_hash
from gigssy.shared.kernel import Money
from gigssy.shared.resilience import CircuitBreaker, CircuitOpen, Guarded
from tests.test_unlocks import _db_ready, _sql

# Once for all: a retry sends the same body. Computed per request, it differed whenever the clock
# passed a full second in between, and the server rightly refused the key (422).
STARTS_AT = datetime.now(UTC).replace(microsecond=0) + timedelta(days=1)
needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


# ---------------------------------------------------------------- D12: one gig per key
def _poster(client: Any) -> dict[str, Any]:
    from tests.test_refunds import _user

    return _user(client, "Retry Poster")  # KYC verified, Terms accepted


def _post(client: Any, who: dict[str, Any], key: str | None, title: str = "Wedding helpers") -> Any:
    start = STARTS_AT
    headers = dict(who["auth"])
    if key:
        headers["Idempotency-Key"] = key
    return client.post(
        "/v1/jobs",
        json={
            "category_code": "event_staff",
            "title": title,
            "description": "Serve food at a wedding from 6 pm to 11 pm.",
            "pay_amount_paise": 120000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=5)).isoformat(),
            "lat": -25.5,
            "lng": 60.5,
            "area_label": "Whitefield",
            "address": "Hall 2, Palm Meadows, Whitefield",
        },
        headers=headers,
    )


def _alerts(job_id: str) -> int:
    rows = _sql(
        "select count(*) as n from ops.outbox where event_type = 'JobPosted' and aggregate_id = $1",
        uuid.UUID(job_id),
    )
    return int(rows[0]["n"])


@needs_db
def test_same_key_twice_is_one_gig_and_one_alert() -> None:
    from tests.test_unlocks import _client

    with _client() as client:
        who = _poster(client)
        key = f"s9-{uuid.uuid4().hex}"
        first = _post(client, who, key)
        again = _post(client, who, key)  # the answer was lost; the phone tries again
        assert first.status_code == 201, first.text
        assert again.status_code == 201, again.text
        assert again.json()["job_id"] == first.json()["job_id"]
        assert _alerts(first.json()["job_id"]) == 1


@needs_db
def test_same_key_with_a_different_gig_is_refused() -> None:
    from tests.test_unlocks import _client

    with _client() as client:
        who = _poster(client)
        key = f"s9-{uuid.uuid4().hex}"
        assert _post(client, who, key).status_code == 201
        other = _post(client, who, key, title="Something else entirely")
        assert other.status_code == 422
        assert other.json()["code"] == "IDEMPOTENCY_KEY_REUSED"


@needs_db
def test_keys_belong_to_one_person_and_no_key_means_a_new_gig_each_time() -> None:
    from tests.test_unlocks import _client

    with _client() as client:
        one, two = _poster(client), _poster(client)
        key = f"s9-{uuid.uuid4().hex}"
        a, b = _post(client, one, key), _post(client, two, key)
        assert a.json()["job_id"] != b.json()["job_id"]  # same key, different people
        c, d = _post(client, one, None), _post(client, one, None)
        assert c.json()["job_id"] != d.json()["job_id"]  # old app versions: as before


@needs_db
def test_two_copies_racing_with_one_key_make_one_gig() -> None:
    """Two API copies get the same retry at the same moment: Postgres makes one wait."""
    from tests.test_unlocks import _client

    with _client() as setup:
        who = _poster(setup)
    key = f"s9-{uuid.uuid4().hex}"

    def send(_: int) -> Any:
        with _client() as copy:
            return _post(copy, who, key)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(send, range(2)))
    assert [r.status_code for r in results] == [201, 201], [r.text for r in results]
    ids = {r.json()["job_id"] for r in results}
    assert len(ids) == 1
    assert _alerts(ids.pop()) == 1


def test_in_memory_keys_behave_like_the_table() -> None:
    keys, user = InMemoryRequestKeys(), uuid.uuid4()
    assert keys.claim(user, "k" * 8, request_hash({"a": 1}), {"job_id": "1"}) is None
    assert keys.claim(user, "k" * 8, request_hash({"a": 1}), {"job_id": "2"}) == {"job_id": "1"}
    with pytest.raises(KeyReused):
        keys.claim(user, "k" * 8, request_hash({"a": 2}), {"job_id": "3"})
    assert request_hash({"a": 1, "b": 2}) == request_hash({"b": 2, "a": 1})


# ---------------------------------------------------------------- D9: off the event loop
def test_webhooks_run_on_a_worker_thread_not_the_event_loop() -> None:
    from fastapi.testclient import TestClient

    from gigssy.config import get_settings
    from gigssy.main import create_app

    seen: dict[str, Any] = {}

    def handler(*args: Any, **kwargs: Any) -> str:
        try:
            asyncio.get_running_loop()
            seen["on_loop"] = True
        except RuntimeError:
            seen["on_loop"] = False  # a plain thread: the loop keeps serving others
        seen["thread"] = threading.get_ident()
        return "ignored"

    app = create_app(replace(get_settings(), app_env="test", redis_url=""))
    app.state.payments = SimpleNamespace(handle_webhook=lambda: handler)
    app.state.trust = SimpleNamespace(kyc_webhook=lambda: handler)
    client = TestClient(app)
    for path in ("/v1/webhooks/razorpay", "/v1/kyc/webhooks/cashfree"):
        seen.clear()
        r = client.post(path, content=b"{}", headers={"X-Razorpay-Signature": "x"})
        assert r.status_code == 200, (path, r.text)
        assert seen["on_loop"] is False, path


# ---------------------------------------------------------------- D13: timeout + breaker
class DeadRazorpay:
    """The SDK's shape (client.order.create): every call fails like a hung gateway."""

    def __init__(self) -> None:
        self.calls = 0
        self.order = SimpleNamespace(create=self._create)

    def _create(self, data: dict[str, Any]) -> dict[str, Any]:
        self.calls += 1
        raise TimeoutError("read timed out")


def test_breaker_opens_after_5_failures_and_the_app_sees_gateway_unavailable() -> None:
    now = [0.0]
    sdk = DeadRazorpay()
    gateway = RazorpayGateway(
        Guarded(sdk, CircuitBreaker("razorpay", clock=lambda: now[0])), b"secret"
    )
    for _ in range(8):
        with pytest.raises(GatewayUnavailable):
            gateway.create_order(Money(4900), "r1", uuid.uuid4())
    assert sdk.calls == 5  # the last 3 failed fast, no waiting on a dead gateway
    now[0] = 31.0
    with pytest.raises(GatewayUnavailable):
        gateway.create_order(Money(4900), "r1", uuid.uuid4())
    assert sdk.calls == 6  # one trial call after 30 s


def test_guarded_passes_results_through_and_resets_on_success() -> None:
    breaker = CircuitBreaker("x", failure_threshold=2)
    ok = Guarded(
        SimpleNamespace(order=SimpleNamespace(create=lambda d: {"id": "order_1"})), breaker
    )
    assert ok.order.create({}) == {"id": "order_1"}
    bad = Guarded(SimpleNamespace(f=lambda: 1 / 0), breaker)
    with pytest.raises(ZeroDivisionError):
        bad.f()
    assert ok.order.create({}) == {"id": "order_1"}  # a success clears the count
    for _ in range(2):
        with pytest.raises(ZeroDivisionError):
            bad.f()
    with pytest.raises(CircuitOpen):
        ok.order.create({})


def test_every_razorpay_http_call_gets_a_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    import requests

    from gigssy.modules.payments.infra.wiring import RAZORPAY_TIMEOUT, _timeout_session

    sent: list[Any] = []
    monkeypatch.setattr(
        requests.Session, "request", lambda self, *a, **kw: sent.append(kw.get("timeout"))
    )
    session = _timeout_session()
    session.post("https://api.razorpay.com/v1/orders", json={})  # how the SDK calls it
    session.get("https://api.razorpay.com/v1/orders/x", timeout=1)  # an explicit one wins
    assert sent == [RAZORPAY_TIMEOUT, 1]


# ---------------------------------------------------------------- reconciliation (22 Dec 2026)
class _Orders:
    """payments.orders in memory, paged like the SQL (oldest first, keyset after)."""

    def __init__(self, rows: list[Any]) -> None:
        self.rows = sorted(rows, key=lambda o: (o.created_at, o.id))

    def stale_created_orders(self, older_than: Any, limit: int, after: Any = None) -> list[Any]:
        due = [o for o in self.rows if o.created_at < older_than]
        if after is not None:
            due = [o for o in due if (o.created_at, o.id) > after]
        return due[:limit]


class _Uow:
    def __init__(self, orders: _Orders) -> None:
        self.payments = orders

    def __enter__(self) -> _Uow:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def commit(self) -> None:
        return None


def _reconcile(count: int, **kw: Any) -> tuple[Any, list[str]]:
    from datetime import UTC, datetime, timedelta

    from gigssy.modules.payments.application.unlocks import Reconcile

    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    rows = [
        SimpleNamespace(
            id=uuid.uuid4(),
            created_at=now - timedelta(hours=20) + timedelta(seconds=i),
            gateway="razorpay",
            gateway_order_id=f"order_{i:04d}",
        )
        for i in range(count)
    ]
    checked: list[str] = []
    gateway = SimpleNamespace(fetch_capture=lambda oid: checked.append(oid))  # never paid
    orders = _Orders(rows)
    run = Reconcile(
        lambda: _Uow(orders),
        SimpleNamespace(get=lambda name: gateway),
        facts=None,  # type: ignore[arg-type]
        clock=SimpleNamespace(now=lambda: now),  # type: ignore[arg-type]
        **kw,
    )
    return run, checked


def test_reconciliation_reaches_orders_behind_100_still_waiting() -> None:
    run, checked = _reconcile(150)
    assert run() == {"still_pending": 150}
    assert len(checked) == len(set(checked)) == 150  # each once, the newest too
    assert checked[-1] == "order_0149"


def test_reconciliation_stops_at_its_cap_and_says_so(caplog: pytest.LogCaptureFixture) -> None:
    run, checked = _reconcile(50, batch=10, max_pages=3)
    with caplog.at_level("WARNING"):
        run()
    assert len(checked) == 30
    assert "reconcile_stopped_early" in caplog.text
