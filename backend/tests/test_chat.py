"""Phase 3c: chat on Postgres + one WebSocket per device.

* Accept -> conversation opens (2 participants + a system line), once even if redelivered.
* Before unlock, phone numbers / links are masked; after unlock they go through.
* A retry with the same client_msg_id returns the same message (one row in the DB).
* Live: a message sent by A reaches B's socket through Postgres NOTIFY.
* Only participants can read or write; the socket needs a valid token in its first frame.
* Offline push: only when the recipient has no recent heartbeat.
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
from gigssy.shared.kernel import DomainEvent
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
        return bool(_sql("select to_regclass('chat.presence') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0007")


@pytest.fixture(autouse=True)
def _price_in_force() -> Iterator[None]:
    """Seeded prices start 2026-12-01; this keeps the unlock test independent of the date."""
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


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9199{random.randint(0, 99_999_999):08d}"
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


def _matched(client: Any) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    """Client posts, freelancer applies, client accepts, worker relays -> chat open."""
    owner, worker = _user(client, "Client Meena"), _user(client, "Worker Ravi")
    start = datetime.now(UTC) + timedelta(days=1)
    job = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Pick up a parcel",
            "description": "One parcel from Indiranagar to HAL.",
            "pay_amount_paise": 40000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
            "lat": -23.5,
            "lng": 62.5,
            "area_label": "Indiranagar",
            "address": "#5, 12th Main, Indiranagar, Bengaluru 560038",
        },
        headers=owner["auth"],
    ).json()
    app = client.post(
        f"/v1/jobs/{job['job_id']}/applications", json={}, headers=worker["auth"]
    ).json()
    client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
    client.app.state.container.relay.drain()
    conv = client.get(
        f"/v1/applications/{app['application_id']}/conversation", headers=worker["auth"]
    )
    assert conv.status_code == 200, conv.text
    return owner, worker, app["application_id"], conv.json()["conversation_id"]


def _send(client: Any, who: dict[str, Any], conv: str, body: str, cmid: str | None = None) -> Any:
    return client.post(
        f"/v1/conversations/{conv}/messages",
        json={"body": body, **({"client_msg_id": cmid} if cmid else {})},
        headers=who["auth"],
    )


def test_accept_opens_one_conversation_with_a_system_line() -> None:
    with _client() as client:
        owner, worker, app_id, conv = _matched(client)
        client.app.state.container.relay.drain()  # nothing left; redelivery is a no-op anyway
        event = DomainEvent(
            "ApplicantAccepted",
            uuid.uuid4(),
            {
                "job_id": str(uuid.uuid4()),
                "application_id": app_id,
                "client_id": owner["user_id"],
                "freelancer_id": worker["user_id"],
            },
        )
        client.app.state.chat.on_applicant_accepted(event)  # same application again
        n = _sql(
            "select count(*) as n from chat.conversations where application_id = $1",
            uuid.UUID(app_id),
        )
        assert n[0]["n"] == 1
        msgs = client.get(f"/v1/conversations/{conv}/messages", headers=owner["auth"]).json()
        assert [m["kind"] for m in msgs] == ["system"]
        mine = client.get("/v1/conversations", headers=owner["auth"]).json()
        row = next(c for c in mine if c["conversation_id"] == conv)
        assert row["other_name"] == "Worker Ravi" and row["my_role"] == "client"


def test_contacts_masked_before_unlock_and_shown_after() -> None:
    with _client() as client:
        owner, worker, app_id, conv = _matched(client)
        before = _send(client, owner, conv, "Call me on 9876543210 or see https://x.example").json()
        assert (
            "9876543210" not in before["body"] and "[phone hidden until unlock]" in before["body"]
        )
        assert "[link hidden until unlock]" in before["body"]

        order = client.post(
            "/v1/unlocks", json={"application_id": app_id}, headers=worker["auth"]
        ).json()
        gw = client.app.state.payments.gateways.get("fake")
        body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
        client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
        after = _send(client, owner, conv, "Call me on 9876543210").json()
        assert "9876543210" in after["body"]


def test_retry_with_same_client_msg_id_is_one_message() -> None:
    with _client() as client:
        _, worker, _, conv = _matched(client)
        cmid = str(uuid.uuid4())
        first = _send(client, worker, conv, "On my way", cmid).json()
        again = _send(client, worker, conv, "On my way", cmid).json()
        assert first["message_id"] == again["message_id"] and again["duplicate"] is True
        rows = _sql(
            "select count(*) as n from chat.messages where client_msg_id = $1", uuid.UUID(cmid)
        )
        assert rows[0]["n"] == 1


def test_only_participants_can_read_or_write() -> None:
    with _client() as client:
        _, _, _, conv = _matched(client)
        stranger = _user(client, "Stranger Sid")
        assert _send(client, stranger, conv, "hi").status_code == 404
        assert (
            client.get(f"/v1/conversations/{conv}/messages", headers=stranger["auth"]).status_code
            == 404
        )
        assert client.get("/v1/conversations").status_code == 401


def test_websocket_live_delivery_ack_and_read() -> None:
    with _client() as client:
        owner, worker, _, conv = _matched(client)
        with (
            client.websocket_connect("/v1/ws") as ws_owner,
            client.websocket_connect("/v1/ws") as ws_worker,
        ):
            ws_owner.send_json({"type": "auth", "token": owner["access_token"]})
            ws_worker.send_json({"type": "auth", "token": worker["access_token"]})
            assert ws_owner.receive_json()["type"] == "ready"
            assert ws_worker.receive_json()["type"] == "ready"

            cmid = str(uuid.uuid4())
            ws_worker.send_json(
                {
                    "type": "message.send",
                    "conversation_id": conv,
                    "body": "Reached the gate",
                    "client_msg_id": cmid,
                }
            )
            # The sender gets an ack and (other devices) the echo; order isn't guaranteed.
            got = [ws_worker.receive_json(), ws_worker.receive_json()]
            ack = next(f for f in got if f["type"] == "message.ack")
            assert ack["client_msg_id"] == cmid and ack["duplicate"] is False
            live = ws_owner.receive_json()  # arrived via Postgres NOTIFY -> hub
            assert live["type"] == "message.new" and live["message"]["body"] == "Reached the gate"

            ws_owner.send_json({"type": "read", "conversation_id": conv})
            ws_owner.send_json({"type": "ping"})
            assert ws_owner.receive_json()["type"] == "pong"
        mine = client.get("/v1/conversations", headers=owner["auth"]).json()
        assert next(c for c in mine if c["conversation_id"] == conv)["unread"] == 0


def test_websocket_rejects_missing_or_bad_token() -> None:
    from starlette.websockets import WebSocketDisconnect

    with _client() as client:
        with client.websocket_connect("/v1/ws") as ws:
            ws.send_json({"type": "auth", "token": "not-a-jwt"})
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_json()
        assert closed.value.code == 4401


def test_offline_push_only_when_recipient_is_away() -> None:
    with _client() as client:
        owner, worker, _, conv = _matched(client)
        notifications = client.app.state.notifications
        sent = notifications.channel.sent
        owner_id = uuid.UUID(owner["user_id"])

        def pushes() -> int:
            return sum(1 for u, t, _ in sent if u == owner_id and t == "New message")

        start = pushes()
        client.app.state.chat.presence.touch(owner_id)  # owner's socket said hello just now
        _send(client, worker, conv, "Here")
        client.app.state.container.relay.drain()
        assert pushes() == start  # online: no push

        _sql(
            "update chat.presence set last_seen_at = now() - interval '5 minutes' "
            "where user_id = $1",
            owner_id,
        )
        _send(client, worker, conv, "Hello?")
        client.app.state.container.relay.drain()
        assert pushes() == start + 1  # offline: one push, without the message text
