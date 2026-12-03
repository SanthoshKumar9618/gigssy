"""Phase 4a: reports, blocks, suspensions (BR-20, doc 10 Phase 4 admin).

* BR-20: 3 DIFFERENT reporters in 24 h hide the profile (auto suspension) -> can't post/apply,
  public card gone; one person reporting repeatedly counts once.
* Blocks: either direction stops applying and chatting.
* Staff: reports queue, dismiss / warn / suspend (admin only, audited), unsuspend, and timed
  suspensions run out on their own (worker).
"""

from __future__ import annotations

import asyncio
import random
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings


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
            "select 1 from information_schema.columns where table_schema = 'safety' "
            "and table_name = 'suspensions' and column_name = 'source'"
        )
        return bool(rows)
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0008")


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
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _user(client: Any, name: str, *roles: str) -> dict[str, Any]:
    phone = f"+9189{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    uid = uuid.UUID(body["user_id"])
    _sql("update identity.users set kyc_status = 'verified' where id = $1", uid)
    for role in roles:
        _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", uid, role)
    return _login(client, phone, name) if roles else body


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _report(client: Any, by: dict[str, Any], target: dict[str, Any], reason: str = "fraud") -> Any:
    return client.post(
        "/v1/reports",
        json={"reported_user_id": target["user_id"], "reason": reason, "details": "asked for cash"},
        headers=by["auth"],
    )


def _status(user: dict[str, Any]) -> str:
    s: str = _sql("select status from identity.users where id = $1", uuid.UUID(user["user_id"]))[0][
        "status"
    ]
    return s


def _job(client: Any, owner: dict[str, Any]) -> Any:
    start = datetime.now(UTC) + timedelta(days=1)
    return client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Collect a parcel",
            "description": "From the post office to my flat.",
            "pay_amount_paise": 30000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=1)).isoformat(),
            "lat": -21.5,
            "lng": 64.5,
            "area_label": "Jayanagar",
            "address": "#8, 9th Block, Jayanagar, Bengaluru 560069",
        },
        headers=owner["auth"],
    )


def test_three_different_reporters_hide_a_profile_one_person_cannot() -> None:
    with _client() as client:
        target = _user(client, "Shady Sam")
        r1, r2, r3 = (_user(client, f"Reporter {i}") for i in range(3))

        for _ in range(3):  # the same person three times = one report, one vote
            assert _report(client, r1, target).status_code == 201
        _relay(client)
        assert _status(target) == "active"

        _report(client, r2, target)
        assert _report(client, r3, target).status_code == 201
        _relay(client)  # UserSuspended -> Identity status + inbox
        assert _status(target) == "suspended"
        assert client.get(f"/v1/users/{target['user_id']}/public").status_code == 404
        r = _job(client, target)
        assert r.status_code == 403 and r.json()["code"] == "ACCOUNT_SUSPENDED"
        auto = _sql(
            "select source, created_by from safety.suspensions where user_id = $1",
            uuid.UUID(target["user_id"]),
        )
        assert [(a["source"], a["created_by"]) for a in auto] == [("auto", None)]
        inbox = client.get("/v1/inbox", headers=target["auth"]).json()["items"]
        assert "account_suspended" in [i["type"] for i in inbox]
        assert _report(client, target, target).status_code == 422


def test_block_either_way_stops_applying_and_chat() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Kiran"), _user(client, "Worker Joy")
        job_id = _job(client, owner).json()["job_id"]
        assert (
            client.post(
                "/v1/blocks", json={"blocked_user_id": owner["user_id"]}, headers=worker["auth"]
            ).status_code
            == 204
        )
        blocked = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"])
        assert blocked.status_code == 403, blocked.text
        assert [b["user_id"] for b in client.get("/v1/blocks", headers=worker["auth"]).json()] == [
            owner["user_id"]
        ]

        assert (
            client.delete(f"/v1/blocks/{owner['user_id']}", headers=worker["auth"]).status_code
            == 204
        )
        app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"])
        assert app.status_code == 201
        client.post(
            f"/v1/applications/{app.json()['application_id']}/accept", headers=owner["auth"]
        )
        _relay(client)  # chat opens
        conv = client.get(
            f"/v1/applications/{app.json()['application_id']}/conversation", headers=owner["auth"]
        ).json()["conversation_id"]
        client.post(
            "/v1/blocks", json={"blocked_user_id": worker["user_id"]}, headers=owner["auth"]
        )
        msg = client.post(
            f"/v1/conversations/{conv}/messages", json={"body": "hi"}, headers=worker["auth"]
        )
        assert msg.status_code == 403 and msg.json()["code"] == "BLOCKED"


def test_staff_queue_warn_suspend_unsuspend_audited() -> None:
    with _client() as client:
        target, reporter = _user(client, "Rude Raj"), _user(client, "Polite Pam")
        admin, reviewer = (
            _user(client, "Admin Asha", "admin"),
            _user(client, "Rev Ravi", "reviewer"),
        )
        rid = _report(client, reporter, target, "harassment").json()["report_id"]

        queue = client.get("/admin/v1/reports?limit=200", headers=reviewer["auth"]).json()
        row = next(q for q in queue if q["report_id"] == rid)
        assert row["reporters_24h"] == 1 and row["reported_name"] == "Rude Raj"

        warn = {"action": "warn", "note": "first offence"}
        assert (
            client.post(
                f"/admin/v1/reports/{rid}/resolve", json=warn, headers=reviewer["auth"]
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/admin/v1/reports/{rid}/resolve", json=warn, headers=admin["auth"]
            ).json()["status"]
            == "actioned"
        )
        assert (
            client.post(
                f"/admin/v1/reports/{rid}/resolve", json=warn, headers=admin["auth"]
            ).status_code
            == 409
        )
        _relay(client)
        assert "account_warning" in [
            i["type"] for i in client.get("/v1/inbox", headers=target["auth"]).json()["items"]
        ]

        s = client.post(
            f"/admin/v1/users/{target['user_id']}/suspend",
            json={"reason": "repeat harassment", "duration_days": 7},
            headers=admin["auth"],
        )
        assert s.status_code == 201
        _relay(client)
        assert _status(target) == "suspended"
        lift = client.post(
            f"/admin/v1/users/{target['user_id']}/unsuspend",
            json={"note": "appeal accepted"},
            headers=admin["auth"],
        )
        assert lift.json()["lifted"] == 1
        _relay(client)
        assert _status(target) == "active"
        actions = _sql(
            "select action from ops.audit_log where actor_id = $1 order by created_at",
            uuid.UUID(admin["user_id"]),
        )
        assert [a["action"] for a in actions] == ["report.warn", "user.suspend", "user.unsuspend"]
        history = client.get(
            f"/admin/v1/users/{target['user_id']}/suspensions", headers=reviewer["auth"]
        ).json()
        assert history[0]["lifted_at"] is not None


def test_timed_suspension_runs_out_and_reinstates() -> None:
    with _client() as client:
        target, admin = _user(client, "Late Lata"), _user(client, "Admin Abhi", "admin")
        client.post(
            f"/admin/v1/users/{target['user_id']}/suspend",
            json={"reason": "no-shows", "duration_days": 1},
            headers=admin["auth"],
        )
        _relay(client)
        assert _status(target) == "suspended"
        _sql(
            "update safety.suspensions set ends_at = now() - interval '1 minute' "
            "where user_id = $1",
            uuid.UUID(target["user_id"]),
        )
        assert client.app.state.safety.expire_suspensions()() >= 1
        _relay(client)
        assert _status(target) == "active"
