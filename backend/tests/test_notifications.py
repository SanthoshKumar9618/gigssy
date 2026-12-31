"""Phase 2b Notifications: inbox API, preferences, JobPosted nearby fan-out with BR-19's cap.

Doc 10 Phase 2: "worker handlers for JobPosted (nearby fan-out with daily cap),
ApplicationSubmitted, ApplicantAccepted; in-app inbox API". The worker's relay is driven by
hand (``relay.drain()``), exactly what ``python -m gigssy.workers`` does every second.
"""

from __future__ import annotations

import asyncio
import random
import uuid
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.notifications.domain.models import (
    IST,
    NotificationPreferences,
    fanout_radius_cap_km,
    ist_day_start,
)
from gigssy.shared.kernel import DomainError, DomainEvent
from tests.legal_helper import accept_terms


# ---------------------------------------------------------------- pure rules (no DB)
def test_quiet_hours_wrap_midnight() -> None:
    p = NotificationPreferences(uuid.uuid4(), quiet_from=time(22, 0), quiet_to=time(7, 0))
    assert not p.can_send_job_push(time(23, 30), sent_today=0)
    assert not p.can_send_job_push(time(6, 59), sent_today=0)
    assert p.can_send_job_push(time(12, 0), sent_today=0)


def test_daily_cap_and_master_switch() -> None:
    p = NotificationPreferences(uuid.uuid4(), max_job_pushes_per_day=20)
    assert p.can_send_job_push(time(12, 0), sent_today=19)
    assert not p.can_send_job_push(time(12, 0), sent_today=20)
    off = NotificationPreferences(uuid.uuid4(), push_enabled=False)
    assert not off.can_send_job_push(time(12, 0), 0) and not off.can_send_transactional_push()


def test_preferences_validation() -> None:
    with pytest.raises(DomainError):
        NotificationPreferences(uuid.uuid4(), job_alert_radius_km=26)
    with pytest.raises(DomainError):
        NotificationPreferences(uuid.uuid4(), quiet_from=time(22, 0))


def test_backpressure_shrinks_radius_and_ist_day() -> None:
    now = datetime(2026, 11, 30, 20, 0, tzinfo=UTC)  # 01:30 IST on 1 Dec
    assert fanout_radius_cap_km(now - timedelta(seconds=30), now) == 25
    assert fanout_radius_cap_km(now - timedelta(minutes=3), now) == 2
    start = ist_day_start(now)
    assert start.tzinfo == IST and (start.day, start.hour) == (1, 0)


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
        rows = _sql(
            "select 1 from information_schema.columns "
            "where table_schema = 'notify' and table_name = 'preferences' "
            "and column_name = 'alert_location'"
        )
        return bool(rows)
    except Exception:
        return False


needs_db = pytest.mark.skipif(
    not _db_ready(), reason="no Postgres at migration 0002 (run: alembic upgrade head)"
)


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9193{random.randint(0, 99_999_999):08d}"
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


def _spot() -> tuple[float, float]:
    """A random point in the sea west of India: far from test_jobs' spots and real users."""
    return round(random.uniform(-30.0, -20.0), 5), round(random.uniform(55.0, 65.0), 5)


def _alerts_at(client: Any, who: dict[str, Any], lat: float, lng: float, **kw: Any) -> None:
    body = {"alert_lat": lat, "alert_lng": lng, **kw}
    r = client.put("/v1/me/notification-prefs", json=body, headers=who["auth"])
    assert r.status_code == 200, r.text


def _post(client: Any, owner: dict[str, Any], lat: float, lng: float, **kw: Any) -> str:
    start = datetime.now(UTC) + timedelta(days=1)
    body = {
        "category_code": "event_staff",
        "title": "Registration desk staff",
        "description": "Help check in 300 guests at a college fest.",
        "pay_amount_paise": 80000,
        "pay_unit": "day",
        "slots": 1,
        "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(hours=6)).isoformat(),
        "lat": lat,
        "lng": lng,
        "area_label": "Indiranagar",
        "address": "#12, 100 Feet Road, Indiranagar, Bengaluru 560038",
        **kw,
    }
    r = client.post("/v1/jobs", json=body, headers=owner["auth"])
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def _inbox(client: Any, who: dict[str, Any], **params: Any) -> dict[str, Any]:
    r = client.get("/v1/inbox", params=params, headers=who["auth"])
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


def _pushes_to(client: Any, who: dict[str, Any]) -> list[str]:
    uid = uuid.UUID(who["user_id"])
    return [t for (u, t, _b) in client.app.state.notifications.channel.sent if u == uid]


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


@needs_db
def test_preferences_round_trip_and_validation() -> None:
    with _client() as client:
        me = _user(client, "Prefs Pat")
        r = client.get("/v1/me/notification-prefs", headers=me["auth"])
        assert r.json()["job_alert_radius_km"] == 5 and r.json()["alert_lat"] is None

        _alerts_at(
            client, me, 12.97, 77.64, job_alert_radius_km=3, quiet_from="22:00", quiet_to="07:00"
        )
        got = client.get("/v1/me/notification-prefs", headers=me["auth"]).json()
        assert got["job_alert_radius_km"] == 3 and got["quiet_from"] == "22:00:00"
        assert abs(got["alert_lat"] - 12.97) < 1e-6

        bad = client.put("/v1/me/notification-prefs", json={"alert_lat": 1.0}, headers=me["auth"])
        assert bad.status_code == 422
        assert client.get("/v1/inbox").status_code == 401


@needs_db
def test_job_posted_reaches_only_nearby_interested_freelancers() -> None:
    lat, lng = _spot()
    with _client() as client:
        poster = _user(client, "Poster")
        near = _user(client, "Near Nita")  # ~1 km away, 5 km radius -> alerted
        far = _user(client, "Far Faiz")  # ~10 km away, 5 km radius -> not
        wrong_skill = _user(client, "Tutor Tara")  # nearby but only does tuition -> not
        _alerts_at(client, near, lat + 0.009, lng)
        _alerts_at(client, far, lat + 0.09, lng)
        _alerts_at(client, wrong_skill, lat, lng + 0.005)
        _alerts_at(client, poster, lat, lng)  # the poster never alerts themselves
        _sql(
            "insert into identity.user_skills (user_id, category_code) values ($1, 'tuition')",
            uuid.UUID(wrong_skill["user_id"]),
        )

        job_id = _post(client, poster, lat, lng)
        _relay(client)

        items = _inbox(client, near)["items"]
        assert [i["type"] for i in items] == ["job_nearby"]
        assert items[0]["data"]["job_id"] == job_id and items[0]["read"] is False
        assert len(_pushes_to(client, near)) == 1
        for nobody in (far, wrong_skill, poster):
            assert _inbox(client, nobody)["items"] == []


@needs_db
def test_no_gig_alert_across_a_block_either_way() -> None:
    """F4.2: a blocked person hears nothing about the other's gigs, whoever blocked whom."""
    lat, lng = _spot()
    with _client() as client:
        poster = _user(client, "Poster Priya")
        blocked_by_poster = _user(client, "Blocked Bala")  # the poster blocked them
        blocker = _user(client, "Blocker Bina")  # they blocked the poster
        friend = _user(client, "Friend Farah")  # no block: still alerted
        for who in (blocked_by_poster, blocker, friend):
            _alerts_at(client, who, lat, lng)
        client.post(
            "/v1/blocks",
            json={"blocked_user_id": blocked_by_poster["user_id"]},
            headers=poster["auth"],
        )
        client.post(
            "/v1/blocks", json={"blocked_user_id": poster["user_id"]}, headers=blocker["auth"]
        )

        _post(client, poster, lat, lng)
        _relay(client)

        assert [i["type"] for i in _inbox(client, friend)["items"]] == ["job_nearby"]
        for nobody in (blocked_by_poster, blocker):
            assert _inbox(client, nobody)["items"] == []
            assert _pushes_to(client, nobody) == []


@needs_db
def test_redelivered_event_does_not_duplicate_inbox_or_push() -> None:
    lat, lng = _spot()
    with _client() as client:
        poster, fan = _user(client, "Poster"), _user(client, "Fan")
        _alerts_at(client, fan, lat, lng)
        event = DomainEvent(
            "JobPosted",
            uuid.uuid4(),
            {
                "job_id": str(uuid.uuid4()),
                "client_id": poster["user_id"],
                "title": "Dog walker",
                "category": "dog_walking",
                "area_label": "HSR",
                "starts_at": datetime.now(UTC).isoformat(),
                "lat": lat,
                "lng": lng,
            },
        )
        svc = client.app.state.notifications
        svc.on_job_posted(event)
        svc.on_job_posted(event)  # at-least-once delivery: the same event again
        assert len(_inbox(client, fan)["items"]) == 1
        assert len(_pushes_to(client, fan)) == 1


@needs_db
def test_daily_push_cap_keeps_inbox_complete() -> None:
    """BR-19: pushes stop at the cap; the inbox (source of truth) still gets every job."""
    lat, lng = _spot()
    with _client() as client:
        poster, fan = _user(client, "Poster"), _user(client, "Capped Chetan")
        _alerts_at(client, fan, lat, lng, max_job_pushes_per_day=2)
        for _ in range(3):
            _post(client, poster, lat, lng)
        _relay(client)
        assert len(_inbox(client, fan)["items"]) == 3
        assert len(_pushes_to(client, fan)) == 2


@needs_db
def test_application_and_acceptance_alerts_then_mark_read() -> None:
    lat, lng = _spot()
    with _client() as client:
        poster, worker = _user(client, "Client Kiran"), _user(client, "Worker Wasim")
        job_id = _post(client, poster, lat, lng)
        r = client.post(
            f"/v1/jobs/{job_id}/applications", json={"note": "Free"}, headers=worker["auth"]
        )
        assert r.status_code == 201, r.text
        app_id = r.json()["application_id"]
        _relay(client)

        inbox = _inbox(client, poster)
        assert [i["type"] for i in inbox["items"]] == ["application_new"]
        assert inbox["unread_count"] == 1

        r = client.post(f"/v1/applications/{app_id}/accept", headers=poster["auth"])
        assert r.status_code == 200, r.text
        _relay(client)
        mine = _inbox(client, worker)["items"]
        assert [i["type"] for i in mine] == ["application_accepted"]

        # Someone else's item ids are ignored; only the caller's rows change.
        other = mine[0]["id"]
        client.post("/v1/inbox/read", json={"item_ids": [other]}, headers=poster["auth"])
        assert _inbox(client, worker)["unread_count"] == 1
        client.post("/v1/inbox/read", json={}, headers=poster["auth"])  # mark all
        assert _inbox(client, poster)["unread_count"] == 0


@needs_db
def test_inbox_keyset_pagination() -> None:
    lat, lng = _spot()
    with _client() as client:
        poster, fan = _user(client, "Poster"), _user(client, "Pager")
        _alerts_at(client, fan, lat, lng)
        for _ in range(3):
            _post(client, poster, lat, lng)
        _relay(client)
        first = _inbox(client, fan, limit=2)
        assert len(first["items"]) == 2 and first["next_before"]
        rest = _inbox(client, fan, limit=2, before=first["next_before"])
        assert len(rest["items"]) == 1 and rest["next_before"] is None
        ids = {i["id"] for i in first["items"]} | {i["id"] for i in rest["items"]}
        assert len(ids) == 3
