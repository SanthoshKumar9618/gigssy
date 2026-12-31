"""Phase 3a: pay to unlock, end to end on Postgres (doc 10 Phase 3 exit checks, backend part).

* Only a SIGNED webhook grants the unlock (BR-07); a bad signature is refused and logged.
* Duplicate and out-of-order webhooks -> exactly one unlock (doc 8 game day 2).
* Webhook never arrives -> reconciliation grants it (game day 3); unpaid 24 h -> expired.
* The ledger is balanced (debits = credits per txn_id).
* Only the ACCEPTED freelancer can open an order; a double tap returns the same order.
* After the unlock, that freelancer (and only they) sees the address.
"""

from __future__ import annotations

import asyncio
import json
import random
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from tests.legal_helper import accept_terms
from tests.old_fee import fee_order


def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


def _sql(query: str, *args: object) -> Any:
    import asyncpg

    async def run() -> Any:
        conn = await asyncpg.connect(_dsn(), timeout=15)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def _db_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('jobs.status_history') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0004")


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9197{random.randint(0, 99_999_999):08d}"
    client.post("/v1/auth/otp/request", json={"phone_e164": phone})
    _, code = client.app.state.identity.sender.sent[-1]
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    ).json()
    accept_terms(client, body)
    _sql(
        "update identity.users set kyc_status = 'verified' where id = $1",
        uuid.UUID(body["user_id"]),
    )
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _accepted(client: Any) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    """Client posts a delivery gig, freelancer applies, client accepts."""
    owner, worker = _user(client, "Client Chitra"), _user(client, "Worker Varun")
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Deliver lunch boxes",
            "description": "Twelve tiffins to offices in Koramangala.",
            "pay_amount_paise": 70000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "lat": -25.5,
            "lng": 60.5,
            "area_label": "Koramangala",
            "address": "#7, 5th Block, Koramangala, Bengaluru 560095",
        },
        headers=owner["auth"],
    ).json()
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications",
        json={"note": "Have a bike"},
        headers=worker["auth"],
    ).json()
    assert client.post(
        f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"]
    ).is_success
    return owner, worker, job["job_id"], app["application_id"]


def _open(client: Any, worker: dict[str, Any], app_id: str, key: str | None = None) -> Any:
    headers = {**worker["auth"], **({"Idempotency-Key": key} if key else {})}
    return client.post("/v1/unlocks", json={"application_id": app_id}, headers=headers)


def _webhook(client: Any, body: bytes, signature: str) -> Any:
    return client.post(
        "/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": signature}
    )


def _gateway(client: Any) -> Any:
    return client.app.state.payments.gateways.get("fake")


def test_an_accepted_worker_opens_the_contact_free_and_only_they_see_the_address() -> None:
    with _client() as client:
        _, worker, job_id, app_id = _accepted(client)
        before = client.get(f"/v1/jobs/{job_id}", headers=worker["auth"]).json()
        assert before["address_revealed"] is False

        r = _open(client, worker, app_id)
        assert r.status_code == 201, r.text
        order = r.json()
        assert (order["gateway"], order["amount_paise"], order["status"], order["unlocked"]) == (
            "plan",
            0,
            "paid",
            True,
        )
        oid = uuid.UUID(order["order_id"])  # no money moved: no payment row, no ledger line
        for table in ("payments", "ledger_entries"):
            assert _sql(f"select 1 from payments.{table} where order_id = $1", oid) == []

        client.app.state.container.relay.drain()  # ContactUnlocked -> Jobs + Notifications
        after = client.get(f"/v1/jobs/{job_id}", headers=worker["auth"]).json()
        assert after["address_revealed"] is True and "Koramangala" in str(after)
        inbox = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        assert "unlock_granted" in [i["type"] for i in inbox]

        stranger = _user(client, "Stranger Sam")
        other = client.get(f"/v1/jobs/{job_id}", headers=stranger["auth"]).json()
        assert other["address_revealed"] is False
        mine = f"/v1/unlocks/{order['order_id']}"
        assert client.get(mine, headers=worker["auth"]).json()["unlocked"] is True
        assert client.get(mine, headers=stranger["auth"]).status_code == 404


def test_bad_signature_is_refused_and_logged() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        order = fee_order(client, worker, app_id)
        body, _ = _gateway(client).capture(order["gateway_order_id"], 2900)
        assert _webhook(client, body, "0" * 64).status_code == 400
        tampered = body.replace(b"2900", b"2901")
        _, good_sig = _gateway(client).capture(order["gateway_order_id"], 2900)
        assert _webhook(client, tampered, good_sig).status_code == 400
        assert (
            client.get(f"/v1/unlocks/{order['order_id']}", headers=worker["auth"]).json()[
                "unlocked"
            ]
            is False
        )
        logged = _sql(
            "select count(*) as n from payments.webhook_events where signature_ok = false "
            "and received_at > now() - interval '1 minute'"
        )
        assert logged[0]["n"] >= 2


def test_duplicate_and_replayed_webhooks_give_exactly_one_unlock() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        order = fee_order(client, worker, app_id)
        body, sig = _gateway(client).capture(order["gateway_order_id"], 2900)
        outcomes = [_webhook(client, body, sig).json()["status"] for _ in range(3)]
        assert outcomes == ["unlocked", "duplicate", "duplicate"]
        # Same payment, new event id (gateway retried under a new id): still one unlock
        replay = json.loads(body)
        replay["event_id"] = "evt_retry_" + uuid.uuid4().hex[:8]
        rb = json.dumps(replay).encode()
        assert _webhook(client, rb, _gateway(client).sign(rb)).json()["status"] == "duplicate"

        aid = uuid.UUID(app_id)
        counts = _sql(
            "select (select count(*) from payments.unlocks where application_id = $1) as unlocks,"
            " (select count(*) from payments.payments p join payments.orders o on o.id = p.order_id"
            "  where o.application_id = $1) as payments,"
            " (select count(*) from ops.outbox where event_type = 'ContactUnlocked'"
            "  and aggregate_id = $1) as events",
            aid,
        )[0]
        assert (counts["unlocks"], counts["payments"], counts["events"]) == (1, 1, 1)


def test_ledger_lines_balance_per_transaction() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        order = fee_order(client, worker, app_id)
        _webhook(client, *_gateway(client).capture(order["gateway_order_id"], 2900))
        rows = _sql(
            "select account, direction, amount_paise from payments.ledger_entries "
            "where order_id = $1 order by id",
            uuid.UUID(order["order_id"]),
        )
        debit = sum(r["amount_paise"] for r in rows if r["direction"] == "D")
        credit = sum(r["amount_paise"] for r in rows if r["direction"] == "C")
        assert debit == credit == 2900
        assert {r["account"] for r in rows} == {"gateway_clearing", "revenue_unlock", "gst_payable"}
        unbalanced = _sql(
            "select txn_id from payments.ledger_entries group by txn_id having "
            "sum(case direction when 'D' then amount_paise else -amount_paise end) <> 0"
        )
        assert unbalanced == []  # the nightly check's query, over the whole ledger


def test_only_the_accepted_freelancer_can_open_and_a_double_tap_is_one_order() -> None:
    with _client() as client:
        owner, worker, job_id, app_id = _accepted(client)
        assert _open(client, owner, app_id).status_code == 403  # the client can't
        first = _open(client, worker, app_id, key="tap-tap-0001")
        assert first.status_code == 201, first.text
        again = _open(client, worker, app_id, key="tap-tap-0001")
        assert again.json() == first.json()
        client.app.state.container.relay.drain()  # Jobs now says 'unlocked'
        assert _open(client, worker, app_id, key="tap-tap-0001").json() == first.json()
        other_key = _open(client, worker, app_id, key="tap-tap-0002")
        assert other_key.status_code == 409 and other_key.json()["code"] == "ALREADY_UNLOCKED"

        start = datetime.now(UTC) + timedelta(days=1)
        _sql(
            "update jobs.jobs set slots = 2, status = 'open', starts_at = $2 where id = $1",
            uuid.UUID(job_id),
            start,
        )
        pending = _user(client, "Pending Pia")
        applied = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=pending["auth"])
        assert applied.status_code == 201, applied.text
        r = _open(client, pending, applied.json()["application_id"])
        assert r.status_code == 409 and r.json()["code"] == "NOT_ACCEPTED"
        reused = _open(client, worker, applied.json()["application_id"], key="tap-tap-0001")
        assert reused.status_code == 403  # not their application, whatever the key


def test_an_unpaid_old_fee_order_does_not_block_the_free_contact() -> None:
    """The fee ended while orders were open. The contact opens free; if the old checkout is
    paid after all, that money goes back, with or without a webhook."""
    with _client() as client:
        for lost in (False, True):
            _, worker, _, app_id = _accepted(client)
            old = fee_order(client, worker, app_id)
            opened = _open(client, worker, app_id)
            assert opened.status_code == 201 and opened.json()["unlocked"] is True, opened.text
            assert _order_status(old["order_id"]) == "expired"

            body, sig = _gateway(client).capture(old["gateway_order_id"], 2900)
            if lost:
                _sql(
                    "update payments.orders set created_at = now() - interval '20 minutes' "
                    "where id = $1",
                    uuid.UUID(old["order_id"]),
                )
                client.app.state.payments.reconcile()()
            else:
                assert _webhook(client, body, sig).json()["status"] == "duplicate_paid"
            [refund] = _refunds_of_order(old["order_id"])
            assert (refund["amount_paise"], refund["reason"]) == (2900, "duplicate")


def test_reconciliation_grants_when_webhook_never_arrives_and_expires_unpaid() -> None:
    with _client() as client:
        payments = client.app.state.payments
        _, w1, _, paid_app = _accepted(client)
        _, w2, _, unpaid_app = _accepted(client)
        paid = fee_order(client, w1, paid_app)
        unpaid = fee_order(client, w2, unpaid_app)
        _gateway(client).capture(paid["gateway_order_id"], 2900)  # captured, webhook lost

        _sql(
            "update payments.orders set created_at = now() - interval '20 minutes' where id = $1",
            uuid.UUID(paid["order_id"]),
        )
        _sql(
            "update payments.orders set created_at = now() - interval '25 hours' where id = $1",
            uuid.UUID(unpaid["order_id"]),
        )
        result = payments.reconcile()()
        assert result.get("unlocked", 0) >= 1 and result.get("expired", 0) >= 1
        assert client.get(f"/v1/unlocks/{paid['order_id']}", headers=w1["auth"]).json()["unlocked"]
        assert (
            client.get(f"/v1/unlocks/{unpaid['order_id']}", headers=w2["auth"]).json()["status"]
            == "expired"
        )

        # The late webhook for the reconciled payment changes nothing
        body = json.dumps(
            {
                "event": "payment.captured",
                "event_id": "evt_late_" + uuid.uuid4().hex[:8],
                "order_id": paid["gateway_order_id"],
                "payment_id": _gateway(client)
                .captured[paid["gateway_order_id"]]
                .gateway_payment_id,
                "amount_paise": 2900,
            }
        ).encode()
        assert _webhook(client, body, _gateway(client).sign(body)).json()["status"] == "duplicate"


def test_wrong_amount_never_unlocks() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        order = fee_order(client, worker, app_id)
        body, sig = _gateway(client).capture(order["gateway_order_id"], 100)  # paid ₹1, not ₹29
        assert _webhook(client, body, sig).json()["status"] == "amount_mismatch"
        assert not client.get(f"/v1/unlocks/{order['order_id']}", headers=worker["auth"]).json()[
            "unlocked"
        ]
        # Audit P3: the ₹1 is not kept. It is refunded in full and the order is closed, so
        # reconciliation stops asking about it and the worker can still open the contact.
        refund = _refunds_of_order(order["order_id"])
        assert [(r["amount_paise"], r["reason"], r["source"]) for r in refund] == [
            (100, "other", "system")
        ]
        assert _order_status(order["order_id"]) == "failed"
        assert _open(client, worker, app_id).json()["unlocked"] is True


def _refunds_of_order(order_id: str) -> list[Any]:
    return list(
        _sql(
            "select r.amount_paise, r.reason, r.source, p.gateway_payment_id "
            "from payments.refunds r join payments.payments p on p.id = r.payment_id "
            "where p.order_id = $1",
            uuid.UUID(order_id),
        )
    )


def _order_status(order_id: str) -> str:
    return str(_sql("select status from payments.orders where id = $1", uuid.UUID(order_id))[0][0])


def _expire(order_id: str) -> None:
    _sql("update payments.orders set status = 'expired' where id = $1", uuid.UUID(order_id))


def test_late_capture_after_another_order_was_paid_is_refunded_not_kept() -> None:
    """Audit P2: order A expires unpaid, the worker pays order B, then A's payment lands
    after all. The contact is bought once; A's money goes back in full."""
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        a = fee_order(client, worker, app_id)
        _expire(a["order_id"])
        b = fee_order(client, worker, app_id)
        assert b["order_id"] != a["order_id"]
        assert (
            _webhook(client, *_gateway(client).capture(b["gateway_order_id"], 2900)).json()[
                "status"
            ]
            == "unlocked"
        )

        late = _webhook(client, *_gateway(client).capture(a["gateway_order_id"], 2900))
        assert late.status_code == 200 and late.json()["status"] == "duplicate_paid"
        assert [(r["amount_paise"], r["reason"]) for r in _refunds_of_order(a["order_id"])] == [
            (2900, "duplicate")
        ]
        assert _refunds_of_order(b["order_id"]) == []  # the payment that bought it stays
        unlocks = _sql(
            "select count(*) from payments.unlocks where application_id = $1", uuid.UUID(app_id)
        )[0][0]
        assert unlocks == 1


def test_late_capture_while_newer_order_is_unpaid_unlocks_and_closes_the_newer() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        a = fee_order(client, worker, app_id)
        _expire(a["order_id"])
        b = fee_order(client, worker, app_id)
        late = _webhook(client, *_gateway(client).capture(a["gateway_order_id"], 2900))
        assert late.json()["status"] == "unlocked"
        assert (_order_status(a["order_id"]), _order_status(b["order_id"])) == ("paid", "expired")
        assert _refunds_of_order(a["order_id"]) == []


def test_no_unlock_on_a_finished_gig() -> None:
    """Audit P4: a finished gig counts for a hired worker who never opened the contact; the
    order is refused, and money that was already on its way is refunded instead of unlocking."""
    with _client() as client:
        owner, worker, job_id, app_id = _accepted(client)
        in_flight = fee_order(client, worker, app_id)
        from tests.gig_time import begin

        begin(job_id)
        assert client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"]).is_success
        status = _sql("select status from jobs.applications where id = $1", uuid.UUID(app_id))[0][0]
        assert status == "completed"
        r = _open(client, worker, app_id, key="after-complete-1")
        assert r.status_code == 409

        # Rows from before this fix: an application left 'accepted' on a completed gig.
        _sql("update jobs.applications set status = 'accepted' where id = $1", uuid.UUID(app_id))
        r = _open(client, worker, app_id, key="after-complete-2")
        assert r.status_code == 409 and r.json()["code"] == "JOB_CLOSED"

        paid = _webhook(client, *_gateway(client).capture(in_flight["gateway_order_id"], 2900))
        assert paid.json()["status"] == "refund_scheduled"
        assert [r["amount_paise"] for r in _refunds_of_order(in_flight["order_id"])] == [2900]
        assert not client.get(
            f"/v1/unlocks/{in_flight['order_id']}", headers=worker["auth"]
        ).json()["unlocked"]
