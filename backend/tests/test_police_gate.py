"""Phase 4c: the police-check gate, end to end (doc 10 Phase 4: "police-check request + gate
on flagged categories"; admin: "police-check review").

* A driving gig (flagged category) refuses a freelancer without clearance.
* Freelancer uploads a certificate -> request -> reviewer queue -> audited view -> clear ->
  badge 'cleared' -> can apply. Non-flagged categories never needed it.
* Clearance runs out (valid_until passed) -> worker expires it -> badge 'expired' -> refused.
* A renewal is NOT downgraded when the old certificate expires.
"""

from __future__ import annotations

import asyncio
import random
import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from tests.legal_helper import accept_terms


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
        return bool(_sql("select to_regclass('trust.police_checks') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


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
    phone = f"+9187{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    uid = uuid.UUID(body["user_id"])
    _sql("update identity.users set kyc_status = 'verified' where id = $1", uid)
    for role in roles:
        _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", uid, role)
    return _login(client, phone, name) if roles else body


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _job(client: Any, owner: dict[str, Any], category: str = "driving") -> str:
    start = datetime.now(UTC) + timedelta(days=1)
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": category,
            "title": "Drive my car to the airport",
            "description": "Pick up at 6 am, drop at KIA terminal 2.",
            "pay_amount_paise": 120000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "lat": -19.5,
            "lng": 66.5,
            "area_label": "Hebbal",
            "address": "#3, Hebbal Ring Road, Bengaluru 560024",
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def _apply(client: Any, who: dict[str, Any], job_id: str) -> Any:
    return client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=who["auth"])


def _request_check(client: Any, who: dict[str, Any]) -> str:
    up = client.post(
        "/v1/media/upload-url",
        json={
            "purpose": "police_certificate",
            "content_type": "application/pdf",
            "size_bytes": 200_000,
        },
        headers=who["auth"],
    ).json()
    client.post(f"/v1/media/{up['media_id']}/complete", headers=who["auth"])
    r = client.post(
        "/v1/police-checks", json={"certificate_media_id": up["media_id"]}, headers=who["auth"]
    )
    assert r.status_code == 201, r.text
    check_id: str = r.json()["check_id"]
    return check_id


def _clear(client: Any, reviewer: dict[str, Any], check_id: str, days: int = 365) -> Any:
    return client.post(
        f"/admin/v1/police-checks/{check_id}/decision",
        json={"clear": True, "valid_until": (date.today() + timedelta(days=days)).isoformat()},
        headers=reviewer["auth"],
    )


def _police_status(client: Any, who: dict[str, Any]) -> str:
    status: str = client.get("/v1/me", headers=who["auth"]).json()["police_status"]
    return status


def test_gate_request_review_clear_then_apply() -> None:
    with _client() as client:
        owner, driver = _user(client, "Client Gowri"), _user(client, "Driver Deepak")
        reviewer = _user(client, "Rev Ramya", "reviewer")
        refused = _apply(client, driver, _job(client, owner))
        assert refused.status_code == 403 and refused.json()["code"] == "POLICE_CHECK_REQUIRED"
        assert _apply(client, driver, _job(client, owner, "delivery")).status_code == 201

        check_id = _request_check(client, driver)
        queue = client.get("/admin/v1/police-checks/queue", headers=reviewer["auth"]).json()
        item = next(q for q in queue if q["check_id"] == check_id)
        assert item["display_name"] == "Driver Deepak"
        assert item["has_certificate"] is True and "certificate_url" not in item

        detail = client.get(f"/admin/v1/police-checks/{check_id}", headers=reviewer["auth"]).json()
        assert detail["certificate_url"] and detail["urls_expire_in_seconds"] == 60
        viewed = _sql(
            "select action from ops.audit_log where entity_id = $1 and action = 'pii.view'",
            uuid.UUID(check_id),
        )
        assert len(viewed) == 1  # every open of the certificate is audited

        assert _clear(client, reviewer, check_id).status_code == 200
        done = client.get("/admin/v1/police-checks/decided?limit=1", headers=reviewer["auth"])
        [row] = done.json()  # the newest decision
        assert row["check_id"] == check_id and row["status"] == "cleared" and row["valid_until"]
        assert row["reviewer_name"] == "Rev Ramya" and "certificate_url" not in row
        assert (
            client.get("/admin/v1/police-checks/decided", headers=driver["auth"]).status_code == 403
        )
        _relay(client)  # PoliceCheckDecided -> Identity badge
        assert _police_status(client, driver) == "cleared"
        assert _apply(client, driver, _job(client, owner)).status_code == 201
        assert (
            client.get("/admin/v1/police-checks/queue", headers=driver["auth"]).status_code == 403
        )


def test_expired_clearance_closes_the_gate_again() -> None:
    with _client() as client:
        owner, driver = _user(client, "Client Hari"), _user(client, "Driver Isha")
        reviewer = _user(client, "Rev Jai", "reviewer")
        check_id = _request_check(client, driver)
        _clear(client, reviewer, check_id)
        _relay(client)
        assert _police_status(client, driver) == "cleared"

        _sql(
            "update trust.police_checks set valid_until = current_date - 1 where id = $1",
            uuid.UUID(check_id),
        )
        assert client.app.state.trust.expire_police_clearances()() >= 1
        old = client.get(
            "/admin/v1/police-checks/decided?status=expired&limit=200", headers=reviewer["auth"]
        ).json()
        assert check_id in [c["check_id"] for c in old]
        _relay(client)
        assert _police_status(client, driver) == "expired"
        refused = _apply(client, driver, _job(client, owner))
        assert refused.status_code == 403 and refused.json()["code"] == "POLICE_CHECK_REQUIRED"


def test_renewal_is_not_downgraded_when_the_old_certificate_expires() -> None:
    with _client() as client:
        driver, reviewer = _user(client, "Driver Kabir"), _user(client, "Rev Lakshmi", "reviewer")
        old = _request_check(client, driver)
        _clear(client, reviewer, old, days=30)
        _relay(client)
        new = _request_check(client, driver)  # renews before the old one runs out
        _clear(client, reviewer, new, days=365)
        _relay(client)

        _sql(
            "update trust.police_checks set valid_until = current_date - 1 where id = $1",
            uuid.UUID(old),
        )
        client.app.state.trust.expire_police_clearances()()
        _relay(client)
        statuses = _sql(
            "select id, status from trust.police_checks where user_id = $1",
            uuid.UUID(driver["user_id"]),
        )
        assert {str(r["id"]): r["status"] for r in statuses} == {old: "expired", new: "cleared"}
        assert _police_status(client, driver) == "cleared"  # badge kept


def test_every_outcome_reaches_the_inbox_and_the_note_the_audit_log() -> None:
    with _client() as client:
        driver, reviewer = _user(client, "Driver Dinesh"), _user(client, "Rev Reena", "reviewer")

        def titles() -> list[str]:
            items = client.get("/v1/inbox", headers=driver["auth"]).json()["items"]
            return [i["title"] for i in items if i["type"] == "police_decided"]

        first = _request_check(client, driver)
        r = client.post(
            f"/admin/v1/police-checks/{first}/decision",
            json={"clear": False, "note": "seal not readable"},
            headers=reviewer["auth"],
        )
        assert r.json()["status"] == "rejected"
        _relay(client)
        assert titles() == ["Police verification not accepted"]
        (audit,) = _sql(
            "select data::text as data from ops.audit_log "
            "where entity_id = $1 and action = 'police.reject'",
            uuid.UUID(first),
        )
        assert "seal not readable" in audit["data"]

        second = _request_check(client, driver)
        assert _clear(client, reviewer, second).status_code == 200
        _relay(client)
        assert "Police verification done" in titles()
        _sql(
            "update trust.police_checks set valid_until = current_date - 1 where id = $1",
            uuid.UUID(second),
        )
        client.app.state.trust.expire_police_clearances()()
        _relay(client)
        assert "Police verification expired" in titles() and len(titles()) == 3
