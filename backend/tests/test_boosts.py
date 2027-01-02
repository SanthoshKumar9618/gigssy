"""B5: paid boosts / URGENT (BR-18), end to end on Postgres.

* URGENT is never free: only a client's paid boost sets it, and only for a start within 24 h.
* Same money rules as unlocks: only a SIGNED webhook grants it; the ledger balances
  (revenue_boost + GST); a double tap returns the same order.
* JobBoosted -> Jobs stamps the job URGENT (feed ranks it first while the boost runs) ->
  JobPromoted -> Notifications re-alerts; a "wide" boost reaches 5 km further.
* Job closed while the client was paying -> no boost, full refund scheduled.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from tests.test_notifications import _alerts_at, _inbox, _post, _spot
from tests.test_unlocks import _client, _db_ready, _gateway, _sql, _user, _webhook

pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


def _boost_prices_ready() -> bool:
    try:
        return bool(
            _sql("select count(*) as n from payments.price_book where kind like 'boost_%'")[0]["n"]
        )
    except Exception:
        return False


needs_0011 = pytest.mark.skipif(
    not _boost_prices_ready(), reason="run `alembic upgrade head` (0011_boosts)"
)


@pytest.fixture(autouse=True)
def _boost_price_in_force() -> Iterator[None]:
    """Seeded boost prices start 2026-12-01; cover the window before that so tests run any
    day (same trick as test_unlocks)."""
    for kind, paise in (("boost_urgent", 4900), ("boost_wide", 2900)):
        _sql(
            "insert into payments.price_book (kind, category_code, amount_paise, valid_from, "
            "valid_to) values ($1, 'event_staff', $2, '2026-01-01', '2026-12-01') "
            "on conflict do nothing",
            kind,
            paise,
        )
    yield
    _sql(
        "delete from payments.price_book where kind like 'boost_%' "
        "and valid_from = '2026-01-01' and valid_to = '2026-12-01'"
    )


def _job(client: Any, owner: dict[str, Any], lat: float, lng: float, starts_in: timedelta) -> str:
    start = datetime.now(UTC) + starts_in
    return _post(
        client,
        owner,
        lat,
        lng,
        starts_at=start.isoformat(),
        ends_at=(start + timedelta(hours=6)).isoformat(),
    )


def _buy(client: Any, owner: dict[str, Any], job_id: str, tier: str, key: str | None = None) -> Any:
    headers = {**owner["auth"], **({"Idempotency-Key": key} if key else {})}
    return client.post("/v1/boosts", json={"job_id": job_id, "tier": tier}, headers=headers)


def _pay(client: Any, order: dict[str, Any]) -> Any:
    body, sig = _gateway(client).capture(order["gateway_order_id"], order["amount_paise"])
    return _webhook(client, body, sig)


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _feed_item(client: Any, viewer: dict[str, Any], lat: float, lng: float, job_id: str) -> Any:
    feed = client.get(
        "/v1/jobs", params={"lat": lat, "lng": lng, "radius_km": 5}, headers=viewer["auth"]
    ).json()
    return next(i for i in feed["items"] if i["job_id"] == job_id)


@needs_0011
def test_paid_urgent_boost_stamps_the_job_and_realerts_nearby() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner, near = _user(client, "Boost Bala"), _user(client, "Near Neha")
        _alerts_at(client, near, lat + 0.009, lng)  # ~1 km away
        job_id = _job(client, owner, lat, lng, timedelta(hours=6))
        _relay(client)  # the normal JobPosted alert
        assert len(_inbox(client, near)["items"]) == 1

        r = _buy(client, owner, job_id, "urgent")
        assert r.status_code == 201, r.text
        order = r.json()
        assert order["amount_paise"] == 4900 and order["status"] == "created"
        assert order["active"] is False
        assert _feed_item(client, near, lat, lng, job_id)["urgency"] != "urgent"

        assert _pay(client, order).json()["status"] == "boosted"
        polled = client.get(f"/v1/boosts/{order['order_id']}", headers=owner["auth"]).json()
        assert polled["status"] == "paid" and polled["active"] is True

        _relay(client)  # JobBoosted -> Jobs -> JobPromoted -> Notifications
        assert _feed_item(client, near, lat, lng, job_id)["urgency"] == "urgent"
        titles = [i["title"] for i in _inbox(client, near)["items"]]
        assert any(t.startswith("Urgent gig near you") for t in titles)
        told = [i["type"] for i in _inbox(client, owner)["items"]]
        assert told.count("gig_boosted") == 1  # the client, also if the app was closed

        lines = _sql(
            "select account, direction, amount_paise from payments.ledger_entries "
            "where order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        debit = sum(x["amount_paise"] for x in lines if x["direction"] == "D")
        credit = sum(x["amount_paise"] for x in lines if x["direction"] == "C")
        assert debit == credit == 4900
        assert {x["account"] for x in lines} == {"gateway_clearing", "revenue_boost", "gst_payable"}

        # same boost again while it runs -> refused; a replayed webhook changes nothing
        again = _buy(client, owner, job_id, "urgent")
        assert again.status_code == 409 and again.json()["code"] == "ALREADY_BOOSTED"


@needs_0011
def test_urgent_needs_a_start_within_24h_but_wide_does_not() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Planner Priya")
        later = _job(client, owner, lat, lng, timedelta(days=3))

        r = _buy(client, owner, later, "urgent")
        assert r.status_code == 409 and r.json()["code"] == "BOOST_NOT_ALLOWED"
        assert _buy(client, owner, later, "wide").status_code == 201

        # still never free on create (PDF audit C4)
        free = client.post(
            "/v1/jobs",
            json={
                "category_code": "event_staff",
                "title": "Free urgent?",
                "description": "Trying to skip the boost.",
                "pay_amount_paise": 50000,
                "starts_at": (datetime.now(UTC) + timedelta(hours=3)).isoformat(),
                "ends_at": (datetime.now(UTC) + timedelta(hours=6)).isoformat(),
                "lat": lat,
                "lng": lng,
                "area_label": "Indiranagar",
                "address": "#12, 100 Feet Road, Indiranagar",
                "urgency": "urgent",
            },
            headers=owner["auth"],
        )
        assert free.status_code == 422 and free.json()["code"] == "BOOST_REQUIRED"


@needs_0011
def test_only_the_jobs_client_can_boost_and_a_double_tap_is_one_order() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner, stranger = _user(client, "Owner Omar"), _user(client, "Stranger Sam")
        job_id = _job(client, owner, lat, lng, timedelta(hours=5))

        assert _buy(client, stranger, job_id, "urgent").status_code == 404
        assert _buy(client, owner, str(uuid.uuid4()), "urgent").status_code == 404

        first = _buy(client, owner, job_id, "urgent").json()
        second = _buy(client, owner, job_id, "urgent").json()  # no key: still the same order
        assert first["order_id"] == second["order_id"]
        keyed = _buy(client, owner, job_id, "urgent", key="boost-key-123").json()
        assert keyed["order_id"] == first["order_id"]
        other = client.get(f"/v1/boosts/{first['order_id']}", headers=stranger["auth"])
        assert other.status_code == 404


@needs_0011
def test_job_cancelled_while_paying_gets_a_refund_not_a_boost() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Cancel Kavya")
        job_id = _job(client, owner, lat, lng, timedelta(hours=8))
        order = _buy(client, owner, job_id, "wide").json()
        assert client.post(
            f"/v1/jobs/{job_id}/cancel", json={"reason": "plans changed"}, headers=owner["auth"]
        ).is_success

        assert _pay(client, order).json()["status"] == "refund_scheduled"
        assert not _sql(
            "select 1 from payments.boosts where order_id = $1", uuid.UUID(order["order_id"])
        )
        refunds = _sql(
            "select r.amount_paise, r.status from payments.refunds r "
            "join payments.payments p on p.id = r.payment_id where p.order_id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert [(x["amount_paise"], x["status"]) for x in refunds] == [(2900, "approved")]


@needs_0011
def test_a_boost_whose_webhook_was_lost_starts_by_itself() -> None:
    """Our server (or the bank's message) was down while the client paid."""
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Lost Lata")
        job_id = _job(client, owner, lat, lng, timedelta(hours=6))
        order = _buy(client, owner, job_id, "urgent").json()
        body, sig = _gateway(client).capture(order["gateway_order_id"], 4900)  # never delivered
        _sql(
            "update payments.orders set created_at = now() - interval '20 minutes' where id = $1",
            uuid.UUID(order["order_id"]),
        )
        assert client.app.state.payments.reconcile()()["boosted"] >= 1
        url = f"/v1/boosts/{order['order_id']}"
        assert client.get(url, headers=owner["auth"]).json()["active"] is True
        # The message arrives after all: nothing is counted twice.
        assert _webhook(client, body, sig).json()["status"] == "duplicate"


@needs_0011
def test_a_boost_paid_twice_runs_once_and_the_extra_money_goes_back() -> None:
    def refunds(order_id: str) -> list[int]:
        rows = _sql(
            "select r.amount_paise from payments.refunds r "
            "join payments.payments p on p.id = r.payment_id where p.order_id = $1",
            uuid.UUID(order_id),
        )
        return [x["amount_paise"] for x in rows]

    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Twice Tara")
        job_id = _job(client, owner, lat, lng, timedelta(hours=8))
        old = _buy(client, owner, job_id, "wide").json()
        _sql(
            "update payments.orders set status = 'expired' where id = $1",
            uuid.UUID(old["order_id"]),
        )
        order = _buy(client, owner, job_id, "wide").json()
        assert _pay(client, order).json()["status"] == "boosted"

        # Two payments on one order, then a late one on the older checkout.
        assert _pay(client, order).json()["status"] == "duplicate_paid"
        assert refunds(order["order_id"]) == [2900]
        assert _pay(client, old).json()["status"] == "duplicate_paid"
        assert refunds(old["order_id"]) == [2900]

        boosts = _sql("select order_id from payments.boosts where job_id = $1", uuid.UUID(job_id))
        assert [str(b["order_id"]) for b in boosts] == [order["order_id"]]
        polled = client.get(f"/v1/boosts/{order['order_id']}", headers=owner["auth"]).json()
        assert polled["active"] is True


@needs_0011
def test_wide_boost_reaches_freelancers_5km_further() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner, far = _user(client, "Wide Wasim"), _user(client, "Far Farah")
        _alerts_at(client, far, lat + 0.072, lng)  # ~8 km away, radius 5 km
        job_id = _job(client, owner, lat, lng, timedelta(days=2))
        _relay(client)
        assert _inbox(client, far)["items"] == []  # out of her 5 km

        order = _buy(client, owner, job_id, "wide").json()
        assert _pay(client, order).json()["status"] == "boosted"
        _relay(client)

        items = _inbox(client, far)["items"]
        assert len(items) == 1 and items[0]["data"]["job_id"] == job_id


@needs_0011
def test_urgent_stamp_ends_when_the_boost_window_ends() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner, viewer = _user(client, "Stamp Sita"), _user(client, "Viewer Vik")
        job_id = _job(client, owner, lat, lng, timedelta(hours=4))
        order = _buy(client, owner, job_id, "urgent").json()
        _pay(client, order)
        _relay(client)
        assert _feed_item(client, viewer, lat, lng, job_id)["urgency"] == "urgent"

        _sql(
            "update jobs.jobs set boosted_until = now() - interval '1 minute' where id = $1",
            uuid.UUID(job_id),
        )
        assert _feed_item(client, viewer, lat, lng, job_id)["urgency"] == "today"


@needs_0011
def test_boost_options_tell_the_client_what_can_be_bought_now() -> None:
    """F5.1: the app's boost screen reads this, so it never offers what the server refuses."""
    lat, lng = _spot()
    with _client() as client:
        owner, stranger = _user(client, "Owner Opal"), _user(client, "Stranger Sid")
        soon = _job(client, owner, lat, lng, timedelta(hours=5))
        later = _job(client, owner, lat, lng, timedelta(days=3))

        def opts(job_id: str) -> dict[str, Any]:
            r = client.get(f"/v1/jobs/{job_id}/boost-options", headers=owner["auth"])
            assert r.status_code == 200, r.text
            return {o["tier"]: o for o in r.json()["options"]}

        assert (
            client.get(f"/v1/jobs/{soon}/boost-options", headers=stranger["auth"]).status_code
            == 404
        )

        fresh = opts(soon)
        assert fresh["urgent"]["available"] and fresh["urgent"]["price_paise"] == 4900
        assert fresh["wide"]["available"] and fresh["wide"]["price_paise"] == 2900
        assert fresh["urgent"]["reason"] is None and fresh["urgent"]["active_until"] is None

        far = opts(later)  # BR-18: URGENT only within 24 h; wide is fine
        assert not far["urgent"]["available"] and far["urgent"]["reason"] == "starts_too_late"
        assert far["wide"]["available"]

        order = _buy(client, owner, soon, "urgent").json()
        pending = opts(soon)["urgent"]
        assert pending["reason"] == "pending" and pending["pending_order_id"] == order["order_id"]
        assert pending["available"]  # resuming returns the same order

        assert _pay(client, order).status_code == 200
        _relay(client)
        active = opts(soon)["urgent"]
        assert active["reason"] == "active" and not active["available"]
        assert active["active_until"] is not None
