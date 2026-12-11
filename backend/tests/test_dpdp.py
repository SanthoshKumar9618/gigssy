"""Phase 4d: DPDP right to erasure (7-day undo, per-module saga) and right of access (export).

Doc 4 "Account deletion": Identity anonymised; KYC images deleted; chat messages lose the
sender (text kept only if a report is open); inbox and preferences deleted; payments,
ratings and audit rows keep the now-anonymous id.
"""

from __future__ import annotations

import asyncio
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
            "select 1 from information_schema.columns where table_schema = 'identity' "
            "and table_name = 'deletion_requests' and column_name = 'steps'"
        )
        return bool(rows)
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0010")


@pytest.fixture(autouse=True)
def _price_in_force() -> Iterator[None]:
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
    body["phone"] = phone
    return body


def _user(client: Any, name: str, *roles: str) -> dict[str, Any]:
    phone = f"+9186{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    uid = uuid.UUID(body["user_id"])
    _sql("update identity.users set kyc_status = 'verified' where id = $1", uid)
    for role in roles:
        _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", uid, role)
    return _login(client, phone, name) if roles else body


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _uid(u: dict[str, Any]) -> uuid.UUID:
    return uuid.UUID(u["user_id"])


def test_request_is_idempotent_and_can_be_undone() -> None:
    with _client() as client:
        me = _user(client, "Undo Uma")
        first = client.post("/v1/me/deletion-request", headers=me["auth"]).json()
        again = client.post("/v1/me/deletion-request", headers=me["auth"]).json()
        assert first["request_id"] == again["request_id"]
        erase_after = datetime.fromisoformat(first["erase_after"])
        assert timedelta(days=6, hours=23) < erase_after - datetime.now(UTC) <= timedelta(days=7)
        assert client.get(f"/v1/users/{me['user_id']}/public").status_code == 404  # hidden
        refreshed = client.post("/v1/auth/refresh", json={"refresh_token": me["refresh_token"]})
        assert refreshed.status_code == 200  # can still open the app to cancel

        assert client.post("/v1/me/deletion-request/cancel", headers=me["auth"]).status_code == 204
        assert client.get("/v1/me", headers=me["auth"]).json()["status"] == "active"
        assert client.post("/v1/me/deletion-request/cancel", headers=me["auth"]).status_code == 409
        rows = _sql("select status from identity.deletion_requests where user_id = $1", _uid(me))
        assert [r["status"] for r in rows] == ["cancelled"]


def _busy_client_account(client: Any) -> dict[str, Any]:
    """A client with a bit of everything: skills, consent, device, a posted gig with a paid
    unlock, chat, inbox, alert prefs, a KYC file, a rating comment, a block."""
    me = _user(client, "Leaving Lalitha")
    worker = _user(client, "Worker Wes")
    h = me["auth"]
    client.put("/v1/me/skills", json={"category_codes": ["delivery"]}, headers=h)
    client.post("/v1/me/consents", json={"purpose": "marketing", "version": "v1"}, headers=h)
    client.post(
        "/v1/me/devices",
        json={"platform": "android", "push_token": f"tok-{uuid.uuid4()}"},
        headers=h,
    )
    client.put("/v1/me/notification-prefs", json={"alert_lat": 12.9, "alert_lng": 77.6}, headers=h)
    up = client.post(
        "/v1/media/upload-url",
        json={"purpose": "kyc_selfie", "content_type": "image/jpeg", "size_bytes": 1000},
        headers=h,
    ).json()
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Carry groceries upstairs",
            "description": "Ten bags to the 4th floor.",
            "pay_amount_paise": 40000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
            "lat": -18.5,
            "lng": 67.5,
            "area_label": "Malleshwaram",
            "address": "#14, 8th Cross, Malleshwaram, Bengaluru 560003",
        },
        headers=h,
    ).json()
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications", json={}, headers=worker["auth"]
    ).json()
    client.post(f"/v1/applications/{app['application_id']}/accept", headers=h)
    order = client.post(
        "/v1/unlocks", json={"application_id": app["application_id"]}, headers=worker["auth"]
    ).json()
    gw = client.app.state.payments.gateways.get("fake")
    body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
    client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
    _relay(client)  # unlock, chat opens, inbox items
    conv = client.get(f"/v1/applications/{app['application_id']}/conversation", headers=h).json()
    client.post(
        f"/v1/conversations/{conv['conversation_id']}/messages",
        json={"body": "Gate code is 4521"},
        headers=h,
    )
    stranger = _user(client, "Blocked Bob")
    client.post("/v1/blocks", json={"blocked_user_id": stranger["user_id"]}, headers=h)
    _sql(
        "insert into reviews.ratings (id, job_id, rater_id, ratee_id, stars, comment) "
        "values ($1, $2, $3, $4, 4, 'friendly, a bit late')",
        uuid.uuid4(),
        uuid.UUID(job["job_id"]),
        _uid(me),
        _uid(worker),
    )
    me.update(
        job_id=job["job_id"],
        worker=worker,
        conv=conv["conversation_id"],
        order_id=order["order_id"],
        media_id=up["media_id"],
    )
    return me


def _erase_now(client: Any, me: dict[str, Any]) -> None:
    client.post("/v1/me/deletion-request", headers=me["auth"])
    _sql(
        "update identity.deletion_requests set erase_after = now() - interval '1 minute' "
        "where user_id = $1 and status = 'requested'",
        _uid(me),
    )
    assert client.app.state.identity.deletion().start_due() >= 1
    _relay(client)  # AccountErasureDue -> each module; JobCancelled -> refund saga
    _relay(client)


def test_full_erasure_across_modules() -> None:
    with _client() as client:
        me = _busy_client_account(client)
        admin = _user(client, "Admin Ada", "admin")
        uid = _uid(me)
        _erase_now(client, me)

        user = _sql(
            "select display_name, phone_enc, status, bio from identity.users where id = $1", uid
        )[0]
        assert (user["display_name"], bytes(user["phone_enc"]), user["status"]) == (
            "Deleted user",
            b"",
            "deleted",
        )
        counts = _sql(
            "select (select count(*) from identity.devices where user_id = $1) as devices,"
            " (select count(*) from identity.user_skills where user_id = $1) as skills,"
            " (select count(*) from identity.sessions"
            "  where user_id = $1 and revoked_at is null) as live_sessions,"
            " (select count(*) from identity.consents"
            "  where user_id = $1 and withdrawn_at is null) as consents,"
            " (select count(*) from notify.inbox where user_id = $1) as inbox,"
            " (select count(*) from notify.preferences where user_id = $1) as prefs,"
            " (select count(*) from safety.blocks"
            "  where blocker_id = $1 or blocked_id = $1) as blocks,"
            " (select count(*) from media.files"
            "  where owner_id = $1 and status <> 'deleted') as files",
            uid,
        )[0]
        assert dict(counts) == {
            "devices": 0,
            "skills": 0,
            "live_sessions": 0,
            "consents": 0,
            "inbox": 0,
            "prefs": 0,
            "blocks": 0,
            "files": 0,
        }
        job = _sql("select status from jobs.jobs where id = $1", uuid.UUID(me["job_id"]))[0]
        assert job["status"] == "cancelled"
        address = client.app.state.jobs.export_for(uid)["jobs_posted"][0]["address"]
        assert address.startswith("[erased")
        msgs = _sql(
            "select sender_id, body from chat.messages "
            "where conversation_id = $1 and kind = 'text'",
            uuid.UUID(me["conv"]),
        )
        assert [(m["sender_id"], m["body"]) for m in msgs] == [(None, "[message deleted]")]
        assert (
            _sql("select comment from reviews.ratings where rater_id = $1", uid)[0]["comment"]
            is None
        )
        # BR-12 via the saga: the freelancer who paid gets the unlock fee back
        refund = _sql(
            "select r.source, r.amount_paise from payments.refunds r join payments.payments p "
            "on p.id = r.payment_id where p.order_id = $1",
            uuid.UUID(me["order_id"]),
        )
        assert [(r["source"], r["amount_paise"]) for r in refund] == [("system", 2900)]
        # Money records are kept (law), pointing at the anonymous id
        assert (
            _sql(
                "select count(*) as n from payments.orders where user_id = $1", _uid(me["worker"])
            )[0]["n"]
            == 1
        )

        tracker = client.get(
            "/admin/v1/deletion-requests", params={"status": "completed"}, headers=admin["auth"]
        ).json()
        row = next(r for r in tracker if r["user_id"] == me["user_id"])
        assert set(row["steps"]) == {
            "identity",
            "jobs",
            "chat",
            "notifications",
            "safety",
            "media",
            "reviews",
        }

        # Owner rule (11 Dec 2026): nothing about the gig is deleted. Staff still see the
        # deleted person's gig, its applicants and its full status history, just without a name.
        posted = client.get(
            "/admin/v1/jobs", params={"client_id": me["user_id"]}, headers=admin["auth"]
        ).json()["items"]
        assert [(j["job_id"], j["status"]) for j in posted] == [(me["job_id"], "cancelled")]
        assert posted[0]["client_name"] is None  # no public profile any more: no name shown
        detail = client.get(f"/admin/v1/jobs/{me['job_id']}", headers=admin["auth"]).json()
        assert [a["freelancer_id"] for a in detail["applicants"]] == [me["worker"]["user_id"]]
        assert [h["to_status"] for h in detail["history"]][-1] == "cancelled"
        account = client.get(f"/admin/v1/users/{me['user_id']}", headers=admin["auth"])
        assert account.status_code == 200 and account.json()["status"] == "deleted"
        assert account.json()["display_name"] == "Deleted user"

        again = _login(client, me["phone"], "Back Again")
        assert again["user_id"] != me["user_id"]  # same number = a brand-new account


def test_chat_text_is_kept_while_a_report_is_open() -> None:
    with _client() as client:
        me = _busy_client_account(client)
        client.post(
            "/v1/reports",
            json={"reported_user_id": me["user_id"], "reason": "harassment"},
            headers=me["worker"]["auth"],
        )
        _erase_now(client, me)
        msgs = _sql(
            "select sender_id, body from chat.messages "
            "where conversation_id = $1 and kind = 'text'",
            uuid.UUID(me["conv"]),
        )
        assert [(m["sender_id"], m["body"]) for m in msgs] == [(None, "Gate code is 4521")]


def test_data_export_has_every_section_and_is_audited() -> None:
    with _client() as client:
        me = _busy_client_account(client)
        r = client.get("/v1/me/data-export", headers=me["auth"])
        assert r.status_code == 200
        data = r.json()
        assert set(data) >= {
            "profile",
            "account",
            "verification",
            "jobs",
            "payments",
            "chat",
            "notifications",
            "safety",
            "media",
            "reviews",
        }
        assert data["profile"]["phone"] == me["phone"]  # their own number, in full
        assert data["account"]["skills"] == ["delivery"]
        assert "Malleshwaram" in data["jobs"]["jobs_posted"][0]["address"]
        assert data["chat"]["messages_sent"][0]["body"] == "Gate code is 4521"
        assert data["notifications"]["notification_preferences"]["alert_location"] == {
            "lat": 12.9,
            "lng": 77.6,
        }
        assert data["reviews"]["ratings_given"][0]["comment"] == "friendly, a bit late"
        assert "reports_about_me" not in str(data)
        audited = _sql(
            "select count(*) as n from ops.audit_log "
            "where action = 'data.export' and entity_id = $1",
            _uid(me),
        )
        assert audited[0]["n"] == 1
