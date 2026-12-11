"""Phase 3b: refunds and the admin money views, end to end on Postgres.

* BR-12 / saga 1: client cancels after unlock -> full refund -> RefundIssued -> inbox.
* Saga 2: money that arrives after the application closed is refunded, never unlocked.
* Gateway down -> retried; after 5 failures -> 'failed' (admin queue) -> admin retry works.
* Manual refunds: two-person rule (API + DB), admin-only, can't exceed what was paid.
* Ledger stays balanced; admin lists (orders, refunds, webhooks, unlocks); dead-letter replay.
"""

from __future__ import annotations

import asyncio
import json
import random
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from tests.legal_helper import accept_terms


def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


def _sql(query: str, *args: object) -> Any:
    import asyncpg

    async def run() -> Any:
        conn = await asyncpg.connect(_dsn(), timeout=3)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def _db_ready() -> bool:
    try:
        rows = _sql(
            "select 1 from information_schema.columns where table_schema = 'payments' "
            "and table_name = 'refunds' and column_name = 'source'"
        )
        return bool(rows)
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0006")


@pytest.fixture(autouse=True)
def _price_in_force() -> Iterator[None]:
    """Seeded prices start 2026-12-01; add the same pre-launch price, remove it after."""
    _sql(
        "insert into payments.price_book (kind, category_code, amount_paise, valid_from, "
        "valid_to) values ('unlock', 'delivery', 2900, '2026-01-01', '2026-12-01') "
        "on conflict do nothing"
    )
    yield
    _sql(
        "delete from payments.price_book where kind = 'unlock' and category_code = 'delivery' "
        "and valid_from = '2026-01-01' and valid_to = '2026-12-01'"
    )


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _login(client: Any, phone: str, name: str) -> dict[str, Any]:
    client.post("/v1/auth/otp/request", json={"phone_e164": phone})
    _, code = client.app.state.identity.sender.sent[-1]
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    ).json()
    accept_terms(client, body)
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _user(client: Any, name: str, *roles: str) -> dict[str, Any]:
    phone = f"+9198{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    uid = uuid.UUID(body["user_id"])
    _sql("update identity.users set kyc_status = 'verified' where id = $1", uid)
    for role in roles:
        _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", uid, role)
    return _login(client, phone, name) if roles else body


def _gw(client: Any) -> Any:
    return client.app.state.payments.gateways.get("fake")


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _accepted(client: Any) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    owner, worker = _user(client, "Client Kala"), _user(client, "Worker Bala")
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Carry flower crates",
            "description": "Twenty crates from KR Market to a van.",
            "pay_amount_paise": 60000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "lat": -24.5,
            "lng": 61.5,
            "area_label": "KR Market",
            "address": "#3, Avenue Road, KR Market, Bengaluru 560002",
        },
        headers=owner["auth"],
    ).json()
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications", json={}, headers=worker["auth"]
    ).json()
    client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
    return owner, worker, job["job_id"], app["application_id"]


def _pay(client: Any, worker: dict[str, Any], app_id: str) -> dict[str, Any]:
    order: dict[str, Any] = client.post(
        "/v1/unlocks", json={"application_id": app_id}, headers=worker["auth"]
    ).json()
    body, sig = _gw(client).capture(order["gateway_order_id"], order["amount_paise"])
    r = client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
    order["webhook"] = r.json()["status"]
    return order


def _payment_id(order_id: str) -> uuid.UUID:
    pid: uuid.UUID = _sql(
        "select id from payments.payments where order_id = $1", uuid.UUID(order_id)
    )[0]["id"]
    return pid


def _unbalanced() -> int:
    return len(
        _sql(
            "select txn_id from payments.ledger_entries group by txn_id having "
            "sum(case direction when 'D' then amount_paise else -amount_paise end) <> 0"
        )
    )


def test_client_cancel_after_unlock_refunds_in_full() -> None:
    with _client() as client:
        owner, worker, job_id, app_id = _accepted(client)
        order = _pay(client, worker, app_id)
        assert order["webhook"] == "unlocked"
        _relay(client)  # application -> unlocked

        r = client.post(
            f"/v1/jobs/{job_id}/cancel", json={"reason": "plans changed"}, headers=owner["auth"]
        )
        assert r.is_success, r.text
        _relay(client)  # JobCancelled -> system refund (approved)
        _relay(client)  # redelivery must not create a second refund
        refunds = _sql(
            "select amount_paise, status, source, requested_by from payments.refunds "
            "where payment_id = $1",
            _payment_id(order["order_id"]),
        )
        assert [
            (r["amount_paise"], r["status"], r["source"], r["requested_by"]) for r in refunds
        ] == [(2900, "approved", "system", None)]

        assert client.app.state.payments.process_refunds()().get("processed", 0) >= 1
        statuses = _sql(
            "select o.status as o, p.status as p from payments.orders o "
            "join payments.payments p on p.order_id = o.id where o.id = $1",
            uuid.UUID(order["order_id"]),
        )[0]
        assert (statuses["o"], statuses["p"]) == ("refunded", "refunded")
        assert _unbalanced() == 0

        _relay(client)  # RefundIssued -> inbox
        inbox = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        refund_items = [i for i in inbox if i["type"] == "refund_issued"]
        assert refund_items and "₹29" in refund_items[0]["title"]


def test_money_after_application_closed_is_refunded_not_unlocked() -> None:
    with _client() as client:
        owner, worker, job_id, app_id = _accepted(client)
        order = client.post(
            "/v1/unlocks", json={"application_id": app_id}, headers=worker["auth"]
        ).json()
        # Client cancels while the freelancer is still on the checkout screen
        client.post(
            f"/v1/jobs/{job_id}/cancel", json={"reason": "plans changed"}, headers=owner["auth"]
        )
        body, sig = _gw(client).capture(order["gateway_order_id"], 2900)
        r = client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        assert r.json()["status"] == "refund_scheduled"
        assert not _sql(
            "select 1 from payments.unlocks where application_id = $1", uuid.UUID(app_id)
        )
        client.app.state.payments.process_refunds()()
        assert (
            _sql("select status from payments.orders where id = $1", uuid.UUID(order["order_id"]))[
                0
            ]["status"]
            == "refunded"
        )


def test_gateway_down_retries_then_admin_queue_then_retry_works() -> None:
    with _client() as client:
        owner, worker, job_id, app_id = _accepted(client)
        admin = _user(client, "Admin Anu", "admin")
        order = _pay(client, worker, app_id)
        _relay(client)
        client.post(f"/v1/jobs/{job_id}/cancel", json={"reason": "rain"}, headers=owner["auth"])
        _relay(client)
        refund_id = _sql(
            "select id from payments.refunds where payment_id = $1", _payment_id(order["order_id"])
        )[0]["id"]

        gw = _gw(client)
        gw.fail_refunds = True
        try:
            for _ in range(5):  # one attempt per worker run
                client.app.state.payments.process_refunds()()
        finally:
            gw.fail_refunds = False
        row = _sql("select status, attempts from payments.refunds where id = $1", refund_id)[0]
        assert (row["status"], row["attempts"]) == ("failed", 5)
        queue = client.get(
            "/admin/v1/refunds", params={"status": "failed"}, headers=admin["auth"]
        ).json()
        assert str(refund_id) in [q["refund_id"] for q in queue]

        r = client.post(f"/admin/v1/refunds/{refund_id}/retry", headers=admin["auth"])
        assert r.json()["status"] == "approved"
        client.app.state.payments.process_refunds()()
        assert (
            _sql("select status from payments.refunds where id = $1", refund_id)[0]["status"]
            == "processed"
        )


def test_manual_refund_needs_a_second_admin() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        a1, a2 = _user(client, "Admin One", "admin"), _user(client, "Admin Two", "admin")
        reviewer = _user(client, "Rev Only", "reviewer")
        order = _pay(client, worker, app_id)
        pid = str(_payment_id(order["order_id"]))
        body = {
            "payment_id": pid,
            "amount_paise": 1000,
            "reason": "goodwill",
            "note": "late client",
        }

        assert (
            client.post("/admin/v1/refunds", json=body, headers=reviewer["auth"]).status_code == 403
        )
        too_much = {**body, "amount_paise": 5000}
        assert (
            client.post("/admin/v1/refunds", json=too_much, headers=a1["auth"]).status_code == 409
        )
        req = client.post("/admin/v1/refunds", json=body, headers=a1["auth"]).json()
        assert req["status"] == "requested"

        self_approve = client.post(
            f"/admin/v1/refunds/{req['refund_id']}/approve", headers=a1["auth"]
        )
        assert self_approve.status_code == 403 and self_approve.json()["code"] == "TWO_PERSON_RULE"
        ok = client.post(f"/admin/v1/refunds/{req['refund_id']}/approve", headers=a2["auth"])
        assert ok.json()["status"] == "approved"
        client.app.state.payments.process_refunds()()
        assert (
            _sql("select status from payments.orders where id = $1", uuid.UUID(order["order_id"]))[
                0
            ]["status"]
            == "partially_refunded"
        )  # ₹10 of ₹29 back

        # The database enforces the rule too, even if someone bypasses the API
        with pytest.raises(Exception, match="check"):
            _sql(
                "update payments.refunds set approved_by = requested_by where id = $1",
                uuid.UUID(req["refund_id"]),
            )
        actions = _sql(
            "select action from ops.audit_log where entity_id = $1 order by created_at",
            uuid.UUID(req["refund_id"]),
        )
        assert [a["action"] for a in actions] == ["refund.request", "refund.approve"]
        assert _unbalanced() == 0


def test_admin_money_views_and_ledger_check() -> None:
    with _client() as client:
        _, worker, _, app_id = _accepted(client)
        staff = _user(client, "Rev Views", "reviewer")
        order = _pay(client, worker, app_id)
        h = staff["auth"]
        orders = client.get(
            "/admin/v1/orders", params={"user_id": worker["user_id"]}, headers=h
        ).json()
        assert [o["order_id"] for o in orders] == [order["order_id"]] and orders[0][
            "status"
        ] == "paid"
        # F3.6: the console needs the captured payment to open a refund on it.
        assert orders[0]["payment_id"] is not None
        assert orders[0]["refundable_paise"] == orders[0]["amount_paise"]
        unlocks = client.get(
            "/admin/v1/unlocks", params={"user_id": worker["user_id"]}, headers=h
        ).json()
        assert [u["application_id"] for u in unlocks] == [app_id]
        client.post(
            "/v1/webhooks/fake", content=b'{"x":1}', headers={"X-Razorpay-Signature": "bad"}
        )
        problems = client.get(
            "/admin/v1/webhooks", params={"only_problems": True}, headers=h
        ).json()
        assert problems and problems[0]["signature_ok"] is False
        check = client.get("/admin/v1/ledger/check", headers=h).json()
        assert check["unbalanced_txns"] == 0
        assert client.app.state.payments.check_ledger() == 0


def test_dead_letter_replay() -> None:
    with _client() as client:
        admin = _user(client, "Admin Dee", "admin")
        reviewer = _user(client, "Rev Dee", "reviewer")
        user = _user(client, "Inbox Ira")
        event_id = uuid.uuid4()
        payload = {
            "client_id": user["user_id"],
            "job_id": str(uuid.uuid4()),
            "application_id": str(uuid.uuid4()),
            "freelancer_id": str(uuid.uuid4()),
            "title": "Parked gig",
        }
        dl_id = _sql(
            "insert into ops.dead_letters (handler, event_id, payload, error, attempts) "
            "values ('relay:ApplicationSubmitted', $1, $2::jsonb, 'boom', 1) returning id",
            event_id,
            json.dumps(payload),
        )[0]["id"]
        listed = client.get("/admin/v1/dead-letters", headers=reviewer["auth"]).json()
        assert dl_id in [d["id"] for d in listed]
        assert (
            client.post(
                f"/admin/v1/dead-letters/{dl_id}/replay", headers=reviewer["auth"]
            ).status_code
            == 403
        )
        r = client.post(f"/admin/v1/dead-letters/{dl_id}/replay", headers=admin["auth"])
        assert r.json()["status"] == "replayed"
        inbox = client.get("/v1/inbox", headers=user["auth"]).json()["items"]
        assert [i["type"] for i in inbox] == ["application_new"]  # the parked event landed
        again = client.post(f"/admin/v1/dead-letters/{dl_id}/replay", headers=admin["auth"])
        assert again.json()["status"] == "already_replayed"
