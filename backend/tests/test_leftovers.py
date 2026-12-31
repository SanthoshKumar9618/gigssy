"""B1/B2 backend leftovers: skills, consents, device tokens, staff user search + detail,
a freelancer's applications for staff, KYC file retention, monthly partition maintenance.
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
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION
from gigssy.modules.identity.infra.account_extras import mask_phone
from gigssy.shared.db import like_contains
from gigssy.shared.kernel import DomainEvent
from gigssy.workers.maintenance import PartitionMaintenance, month_starts, partition_name
from tests.legal_helper import accept_terms


# ---------------------------------------------------------------- pure helpers
def test_mask_phone_and_month_math() -> None:
    assert mask_phone("+919876543210") == "+91 ••••••3210"
    assert month_starts(date(2026, 11, 30), 3) == [
        date(2026, 11, 1),
        date(2026, 12, 1),
        date(2027, 1, 1),
        date(2027, 2, 1),
    ]
    assert partition_name("chat.messages", date(2027, 2, 1)) == "chat.messages_2027_02"


# ---------------------------------------------------------------- DB-backed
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


needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0004")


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
    phone = f"+9196{random.randint(0, 99_999_999):08d}"
    body = _login(client, phone, name)
    for role in roles:
        _sql(
            "insert into identity.user_roles (user_id, role) values ($1, $2)",
            uuid.UUID(body["user_id"]),
            role,
        )
    return _login(client, phone, name) if roles else body


@needs_db
def test_skills_set_validate_and_clear() -> None:
    with _client() as client:
        me = _user(client, "Skilled Sita")
        r = client.put(
            "/v1/me/skills",
            json={"category_codes": ["delivery", "event_staff"]},
            headers=me["auth"],
        )
        assert r.status_code == 200 and r.json()["skills"] == ["delivery", "event_staff"]
        bad = client.put(
            "/v1/me/skills", json={"category_codes": ["rocket_science"]}, headers=me["auth"]
        )
        assert bad.status_code == 422 and "rocket_science" in bad.text
        assert client.get("/v1/me", headers=me["auth"]).json()["skills"] == [
            "delivery",
            "event_staff",
        ]
        cleared = client.put("/v1/me/skills", json={"category_codes": []}, headers=me["auth"])
        assert cleared.json()["skills"] == []


@needs_db
def test_consents_grant_version_withdraw() -> None:
    with _client() as client:
        me = _user(client, "Consent Kavya")
        h = me["auth"]
        for purpose in ("terms", "kyc_processing"):
            r = client.post(
                "/v1/me/consents", json={"purpose": purpose, "version": "v1"}, headers=h
            )
            assert r.status_code == 201, r.text
        # same version again: idempotent; new version: old row closed, new one active
        client.post(
            "/v1/me/consents", json={"purpose": "kyc_processing", "version": "v1"}, headers=h
        )
        client.post(
            "/v1/me/consents", json={"purpose": "kyc_processing", "version": "v2"}, headers=h
        )
        active = {
            c["purpose"]: c["version"] for c in client.get("/v1/me/consents", headers=h).json()
        }
        # privacy comes from the terms screen at sign-up (accept_terms); terms v1 replaced it
        assert active == {"kyc_processing": "v2", "terms": "v1", "privacy": LEGAL_VERSION}
        rows = _sql(
            "select count(*) as n from identity.consents "
            "where user_id = $1 and purpose = 'kyc_processing'",
            uuid.UUID(me["user_id"]),
        )
        assert rows[0]["n"] == 2  # history kept

        assert client.delete("/v1/me/consents/kyc_processing", headers=h).status_code == 204
        assert client.delete("/v1/me/consents/kyc_processing", headers=h).status_code == 404
        assert client.delete("/v1/me/consents/terms", headers=h).status_code == 422
        unknown = client.post(
            "/v1/me/consents", json={"purpose": "spam", "version": "v1"}, headers=h
        )
        assert unknown.status_code == 422


@needs_db
def test_device_token_is_saved_and_moves_between_accounts() -> None:
    token = f"fcm-{uuid.uuid4().hex}"
    with _client() as client:
        a, b = _user(client, "Phone Owner A"), _user(client, "Phone Owner B")
        body = {"platform": "android", "push_token": token, "app_version": "1.0.0"}
        assert client.post("/v1/me/devices", json=body, headers=a["auth"]).status_code == 204
        assert client.post("/v1/me/devices", json=body, headers=a["auth"]).status_code == 204
        assert client.post("/v1/me/devices", json=body, headers=b["auth"]).status_code == 204
        rows = _sql("select user_id from identity.devices where push_token = $1", token)
        assert [str(r["user_id"]) for r in rows] == [b["user_id"]]


@needs_db
def test_sign_out_removes_only_your_own_device_token() -> None:
    token = f"fcm-{uuid.uuid4().hex}"
    with _client() as client:
        a, b = _user(client, "Leaving Lata"), _user(client, "Other Om")
        body = {"platform": "android", "push_token": token, "app_version": "1.0.0"}
        assert client.post("/v1/me/devices", json=body, headers=a["auth"]).status_code == 204

        # B can't remove A's phone (still 204: nothing to learn about other accounts).
        gone = client.request(
            "DELETE", "/v1/me/devices", json={"push_token": token}, headers=b["auth"]
        )
        assert gone.status_code == 204
        assert len(_sql("select 1 from identity.devices where push_token = $1", token)) == 1

        mine = client.request(
            "DELETE", "/v1/me/devices", json={"push_token": token}, headers=a["auth"]
        )
        assert mine.status_code == 204
        assert _sql("select 1 from identity.devices where push_token = $1", token) == []
        again = client.request(
            "DELETE", "/v1/me/devices", json={"push_token": token}, headers=a["auth"]
        )
        assert again.status_code == 204  # unknown token: harmless
        anon = client.request("DELETE", "/v1/me/devices", json={"push_token": token})
        assert anon.status_code == 401


@needs_db
def test_staff_user_search_and_detail() -> None:
    with _client() as client:
        name = f"Findable {uuid.uuid4().hex[:6]}"
        target = _user(client, name)
        staff = _user(client, "Rev Search", "reviewer")
        client.put("/v1/me/skills", json={"category_codes": ["delivery"]}, headers=target["auth"])
        client.post(
            "/v1/me/consents", json={"purpose": "terms", "version": "v1"}, headers=target["auth"]
        )

        by_phone = client.get(
            "/admin/v1/users", params={"q": target["phone"]}, headers=staff["auth"]
        ).json()
        assert [u["user_id"] for u in by_phone] == [target["user_id"]]
        assert by_phone[0]["phone_masked"] == mask_phone(target["phone"])
        assert target["phone"] not in str(by_phone)  # never the full number

        ten_digits = target["phone"][-10:]
        assert (
            client.get("/admin/v1/users", params={"q": ten_digits}, headers=staff["auth"]).json()[
                0
            ]["user_id"]
            == target["user_id"]
        )
        by_name = client.get("/admin/v1/users", params={"q": name}, headers=staff["auth"]).json()
        assert [u["user_id"] for u in by_name] == [target["user_id"]]

        d = client.get(f"/admin/v1/users/{target['user_id']}", headers=staff["auth"]).json()
        assert d["skills"] == ["delivery"] and [c["purpose"] for c in d["consents"]] == [
            "privacy",
            "terms",
        ]
        assert "freelancer" in d["roles"]
        plain = client.get("/admin/v1/users", params={"q": "Findable"}, headers=target["auth"])
        assert plain.status_code == 403


def test_like_contains_escapes_wildcards() -> None:
    assert like_contains("Ravi") == "%Ravi%"
    assert like_contains("50%") == "%50\\%%"
    assert like_contains("a_b") == "%a\\_b%"
    assert like_contains("c:\\x") == "%c:\\\\x%"  # backslash first, so it stays literal


@needs_db
def test_staff_can_list_everyone_and_filter_by_account_status() -> None:
    with _client() as client:
        first, second = _user(client, "List First"), _user(client, "List Second")
        staff = _user(client, "Rev List", "reviewer")
        _sql(
            "update identity.users set status = 'suspended' where id = $1",
            uuid.UUID(first["user_id"]),
        )

        def ids(**params: Any) -> list[str]:
            r = client.get("/admin/v1/users", params=params, headers=staff["auth"])
            assert r.status_code == 200, r.text
            return [u["user_id"] for u in r.json()]

        newest = [staff["user_id"], second["user_id"], first["user_id"]]
        assert ids(limit=3) == newest  # no search text = everyone, newest first
        assert ids(limit=1, offset=1) == [second["user_id"]]
        assert ids(status="suspended", limit=1) == [first["user_id"]]
        assert ids(q="List First", status="active", limit=100).count(first["user_id"]) == 0
        plain = client.get("/admin/v1/users", headers=second["auth"])
        assert plain.status_code == 403


@needs_db
def test_staff_user_search_treats_percent_and_underscore_literally() -> None:
    with _client() as client:
        tag = uuid.uuid4().hex[:6]
        underscored = _user(client, f"Wild_{tag}")
        lookalike = _user(client, f"WildX{tag}")  # "_" as a wildcard would match this too
        staff = _user(client, "Rev Wild", "reviewer")

        def search(q: str) -> list[dict[str, Any]]:
            r = client.get("/admin/v1/users", params={"q": q}, headers=staff["auth"])
            assert r.status_code == 200
            return list(r.json())

        assert [u["user_id"] for u in search(f"Wild_{tag}")] == [underscored["user_id"]]
        assert [u["user_id"] for u in search(f"WildX{tag}")] == [lookalike["user_id"]]
        assert search(f"Wild%{tag}") == []  # no name has a real "%"
        # As wildcards "__" would list every user; literally, only names containing "__".
        assert all("__" in u["display_name"] for u in search("__"))


@needs_db
def test_staff_sees_a_freelancers_applications() -> None:
    with _client() as client:
        owner, worker = _user(client, "Owner Apps"), _user(client, "Worker Apps")
        staff = _user(client, "Rev Apps", "reviewer")
        for uid in (owner["user_id"], worker["user_id"]):
            _sql("update identity.users set kyc_status = 'verified' where id = $1", uuid.UUID(uid))
        start = datetime.now(UTC) + timedelta(days=1)
        job = client.post(
            "/v1/jobs",
            json={
                "category_code": "delivery",
                "title": "Drop parcels in HSR",
                "description": "Ten parcels within 3 km.",
                "pay_amount_paise": 50000,
                "starts_at": start.isoformat(),
                "ends_at": (start + timedelta(hours=2)).isoformat(),
                "lat": -25.0,
                "lng": 60.0,
                "area_label": "HSR",
                "address": "#1, 27th Main, HSR Layout, Bengaluru 560102",
            },
            headers=owner["auth"],
        ).json()
        client.post(f"/v1/jobs/{job['job_id']}/applications", json={}, headers=worker["auth"])

        apps = client.get(
            "/admin/v1/applications",
            params={"freelancer_id": worker["user_id"]},
            headers=staff["auth"],
        ).json()
        assert [(a["job_title"], a["status"]) for a in apps] == [("Drop parcels in HSR", "pending")]
        posted = client.get(
            "/admin/v1/jobs", params={"client_id": owner["user_id"]}, headers=staff["auth"]
        ).json()
        assert [j["job_id"] for j in posted["items"]] == [job["job_id"]]


@needs_db
def test_kyc_files_get_retention_date_and_are_purged() -> None:
    with _client() as client:
        user = _user(client, "Kyc Retain")
        uid = uuid.UUID(user["user_id"])
        media_ids = [uuid.uuid4(), uuid.uuid4()]
        for i, mid in enumerate(media_ids):
            _sql(
                "insert into media.files (id, owner_id, bucket, object_key, purpose, content_type,"
                " size_bytes, status) values ($1, $2, 'kyc-private', $3, $4, 'image/jpeg', 1000,"
                " 'ready')",
                mid,
                uid,
                f"kyc/{uid}/{mid}.jpg",
                ("kyc_id_front", "kyc_selfie")[i],
            )
        decided = datetime.now(UTC) - timedelta(days=31)  # decided 31 days ago -> due now
        media = client.app.state.media
        event = DomainEvent(
            "KycDecided",
            uuid.uuid4(),
            {
                "user_id": str(uid),
                "outcome": "approved",
                "media_ids": ",".join(map(str, media_ids)),
            },
            occurred_at=decided,
        )
        media.on_kyc_decided(event)
        media.on_kyc_decided(event)  # redelivery: same date
        rows = _sql("select delete_after from media.files where id = any($1::uuid[])", media_ids)
        assert all(
            abs((r["delete_after"] - (decided + timedelta(days=30))).total_seconds()) < 1
            for r in rows
        )

        assert media.purge_expired() >= 2
        statuses = _sql("select status from media.files where id = any($1::uuid[])", media_ids)
        assert {r["status"] for r in statuses} == {"deleted"}
        assert ("kyc-private", f"kyc/{uid}/{media_ids[0]}.jpg") in media.store.deleted
        with pytest.raises(Exception, match="media"):
            media.gateway.signed_read_url(media_ids[0])  # deleted files can't be read


@needs_db
def test_partitions_created_ahead_and_idempotent() -> None:
    with _client() as client:
        parts = client.app.state.container.partitions
        far = date(2031, 5, 15)  # a future month nobody uses: safe to create and drop
        names = [
            partition_name(t, d)
            for t in ("chat.messages", "ops.audit_log")
            for d in month_starts(far, 1)[1:]
        ]
        try:
            maint = PartitionMaintenance(parts.session_factory, months_ahead=1)
            assert sorted(maint.ensure(far)) == sorted(names)
            again = maint.ensure(far)
            assert again == []
        finally:
            for n in names:
                _sql(f"drop table if exists {n}")
