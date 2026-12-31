"""Phase 2d (backend): staff console jobs API (doc 10: jobs list and detail with status history
and applicants; manual cancel with a reason).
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
        return bool(_sql("select to_regclass('jobs.status_history') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(
    not _db_ready(), reason="no Postgres at migration 0004 (run: alembic upgrade head)"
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
    """Roles are read at login, so staff roles are granted first, then we log in again."""
    phone = f"+9195{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    uid = uuid.UUID(body["user_id"])
    _sql("update identity.users set kyc_status = 'verified' where id = $1", uid)
    for role in roles:
        _sql("insert into identity.user_roles (user_id, role) values ($1, $2)", uid, role)
    return _login(client, phone, name) if roles else body


def _post(client: Any, owner: dict[str, Any], title: str) -> str:
    start = datetime.now(UTC) + timedelta(days=1)
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": title,
            "description": "Carry 20 boxes from the shop to the van.",
            "pay_amount_paise": 60000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
            "lat": round(random.uniform(-30, -20), 5),
            "lng": round(random.uniform(55, 65), 5),
            "area_label": "Jayanagar",
            "address": "#9, 4th Block, Jayanagar, Bengaluru 560011",
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def test_only_staff_can_see_admin_jobs() -> None:
    with _client() as client:
        plain = _user(client, "Plain Priya")
        assert client.get("/admin/v1/jobs").status_code == 401
        assert client.get("/admin/v1/jobs", headers=plain["auth"]).status_code == 403


def test_list_filters_and_pages() -> None:
    tag = uuid.uuid4().hex[:8]
    with _client() as client:
        owner, staff = _user(client, "Owner Uma"), _user(client, "Rev Ravi", "reviewer")
        ids = [_post(client, owner, f"Boxes {tag} #{n}") for n in range(3)]

        first = client.get(
            "/admin/v1/jobs", params={"q": tag, "limit": 2}, headers=staff["auth"]
        ).json()
        assert [i["job_id"] for i in first["items"]] == [ids[2], ids[1]]  # newest first
        assert first["items"][0]["client_name"] == "Owner Uma"
        assert first["status_counts"]["open"] >= 3
        rest = client.get(
            "/admin/v1/jobs",
            params={"q": tag, "limit": 2, "cursor": first["next_cursor"]},
            headers=staff["auth"],
        ).json()
        assert [i["job_id"] for i in rest["items"]] == [ids[0]] and rest["next_cursor"] is None

        # The user page shows this total: one person's jobs, not everybody's.
        mine = client.get(
            "/admin/v1/jobs", params={"client_id": owner["user_id"]}, headers=staff["auth"]
        ).json()
        assert mine["status_counts"] == {"open": 3}

        none = client.get(
            "/admin/v1/jobs", params={"q": tag, "status": "cancelled"}, headers=staff["auth"]
        ).json()
        assert none["items"] == []
        bad = client.get("/admin/v1/jobs", params={"status": "nope"}, headers=staff["auth"])
        assert bad.status_code == 422


def test_search_treats_percent_and_underscore_literally() -> None:
    tag = uuid.uuid4().hex[:8]
    with _client() as client:
        owner, staff = _user(client, "Owner Wild"), _user(client, "Rev Wild", "reviewer")
        underscored = _post(client, owner, f"Crates_{tag} to van")
        lookalike = _post(client, owner, f"CratesX{tag} to van")  # "_" as a wildcard hits this

        def search(q: str) -> list[str]:
            r = client.get("/admin/v1/jobs", params={"q": q}, headers=staff["auth"])
            assert r.status_code == 200
            return [i["job_id"] for i in r.json()["items"]]

        assert search(f"Crates_{tag}") == [underscored]
        assert search(f"CratesX{tag}") == [lookalike]
        assert search(f"Crates%{tag}") == []  # no title has a real "%"


def test_detail_shows_applicants_and_history_without_address() -> None:
    with _client() as client:
        owner, worker = _user(client, "Owner Odi"), _user(client, "Worker Wes")
        staff = _user(client, "Rev Rhea", "reviewer")
        job_id = _post(client, owner, "Shift boxes to the van")
        r = client.post(
            f"/v1/jobs/{job_id}/applications", json={"note": "Have a bike"}, headers=worker["auth"]
        )
        app_id = r.json()["application_id"]
        assert client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"]).is_success

        d = client.get(f"/admin/v1/jobs/{job_id}", headers=staff["auth"]).json()
        assert d["status"] == "filled" and d["filled_slots"] == 1
        assert [(a["display_name"], a["status"]) for a in d["applicants"]] == [
            ("Worker Wes", "accepted")
        ]
        assert [(h["from_status"], h["to_status"]) for h in d["history"]] == [
            (None, "open"),
            ("open", "filled"),
        ]
        assert "address" not in str(d).lower()  # staff don't get the address or exact pin
        assert (
            client.get(f"/admin/v1/jobs/{uuid.uuid4()}", headers=staff["auth"]).status_code == 404
        )


def test_admin_cancel_is_audited_and_reviewer_cannot_cancel() -> None:
    with _client() as client:
        owner = _user(client, "Owner Ira")
        reviewer = _user(client, "Rev Rao", "reviewer")
        admin = _user(client, "Admin Asha", "admin")
        job_id = _post(client, owner, "Suspicious box job")
        body = {"reason": "Fake post reported twice"}

        denied = client.post(f"/admin/v1/jobs/{job_id}/cancel", json=body, headers=reviewer["auth"])
        assert denied.status_code == 403

        r = client.post(f"/admin/v1/jobs/{job_id}/cancel", json=body, headers=admin["auth"])
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["status"] == "cancelled" and d["cancelled_at"]
        assert d["history"][-1] == {
            **d["history"][-1],
            "from_status": "open",
            "to_status": "cancelled",
        }
        (action,) = d["staff_actions"]
        assert action["action"] == "job.cancel" and action["actor_id"] == admin["user_id"]
        assert action["data"]["reason"] == "Fake post reported twice"

        event = _sql(
            "select payload->>'reason' as reason from ops.outbox "
            "where event_type = 'JobCancelled' and aggregate_id = $1",
            uuid.UUID(job_id),
        )
        assert event[0]["reason"] == "staff: Fake post reported twice"

        again = client.post(f"/admin/v1/jobs/{job_id}/cancel", json=body, headers=admin["auth"])
        assert again.status_code == 409  # already cancelled
        short = client.post(
            f"/admin/v1/jobs/{job_id}/cancel", json={"reason": "x"}, headers=admin["auth"]
        )
        assert short.status_code == 422
