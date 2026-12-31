"""Phase 2a Marketplace: jobs on Postgres, end to end through the HTTP API.

Doc 10 Phase 2 exit checks covered here: the core loop up to "accepted", the concurrency test
(two clients accepting the last slot -> one SLOTS_FULL), the GiST feed index, and unverified
users blocked from posting and applying with the right error codes.
"""

from __future__ import annotations

import asyncio
import random
import threading
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.jobs.application.use_cases import ApplicationCmd
from gigssy.modules.jobs.domain.models import SlotsFull
from tests.gig_time import begin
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
        return bool(_sql("select to_regclass('jobs.jobs') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")


# ---------------------------------------------------------------- helpers
def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _user(client: Any, name: str, *, kyc: bool = True, police: bool = False) -> dict[str, Any]:
    phone = f"+9192{random.randint(0, 99_999_999):08d}"
    client.post("/v1/auth/otp/request", json={"phone_e164": phone})
    _, code = client.app.state.identity.sender.sent[-1]
    body: dict[str, Any] = client.post(
        "/v1/auth/otp/verify", json={"phone_e164": phone, "code": code, "display_name": name}
    ).json()
    accept_terms(client, body)
    if kyc or police:  # stand-in for a reviewer's approval (tested in test_trust.py)
        _sql(
            "update identity.users set kyc_status = $2, police_status = $3 where id = $1",
            uuid.UUID(body["user_id"]),
            "verified" if kyc else "none",
            "cleared" if police else "none",
        )
    body["auth"] = {"Authorization": f"Bearer {body['access_token']}"}
    return body


def _spot() -> tuple[float, float]:
    """A random point; other runs' jobs may still be nearby, so asserts filter to our jobs."""
    return round(random.uniform(15.0, 25.0), 5), round(random.uniform(70.0, 80.0), 5)


def _job_body(lat: float, lng: float, **overrides: Any) -> dict[str, Any]:
    start = datetime.now(UTC) + timedelta(days=1)
    body = {
        "category_code": "event_staff",
        "title": "Registration desk staff",
        "description": "Help check in 300 guests at a college fest. Smart casuals.",
        "pay_amount_paise": 80000,
        "pay_unit": "day",
        "slots": 1,
        "starts_at": start.isoformat(),
        "ends_at": (start + timedelta(hours=6)).isoformat(),
        "lat": lat,
        "lng": lng,
        "area_label": "Indiranagar",
        "address": "#12, 100 Feet Road, Indiranagar, Bengaluru 560038",
    }
    body.update(overrides)
    return body


def _post(client: Any, owner: dict[str, Any], lat: float, lng: float, **kw: Any) -> str:
    resp = client.post("/v1/jobs", json=_job_body(lat, lng, **kw), headers=owner["auth"])
    assert resp.status_code == 201, resp.text
    job_id: str = resp.json()["job_id"]
    return job_id


def _apply(client: Any, who: dict[str, Any], job_id: str) -> Any:
    return client.post(
        f"/v1/jobs/{job_id}/applications", json={"note": "Free all day"}, headers=who["auth"]
    )


# ---------------------------------------------------------------- posting (BR-01, BR-18)
def test_unverified_client_cannot_post_and_verified_can() -> None:
    lat, lng = _spot()
    with _client() as client:
        unverified = _user(client, "New Client", kyc=False)
        resp = client.post("/v1/jobs", json=_job_body(lat, lng), headers=unverified["auth"])
        assert resp.status_code == 403 and resp.json()["code"] == "KYC_REQUIRED"

        verified = _user(client, "Kavya Client")
        job_id = _post(client, verified, lat, lng)
    row = _sql("select status, address_enc from jobs.jobs where id = $1", uuid.UUID(job_id))[0]
    assert row["status"] == "open"
    assert b"Indiranagar" not in bytes(row["address_enc"])  # address encrypted at rest
    event = _sql("select payload from ops.outbox where aggregate_id = $1", uuid.UUID(job_id))[0]
    assert '"lat": ' in event["payload"] and str(lat) not in event["payload"]  # rounded, doc 6


def test_free_urgent_and_unknown_category_are_rejected() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        urgent = client.post(
            "/v1/jobs", json=_job_body(lat, lng, urgency="urgent"), headers=owner["auth"]
        )
        assert urgent.status_code == 422 and urgent.json()["code"] == "BOOST_REQUIRED"
        bad = client.post(
            "/v1/jobs", json=_job_body(lat, lng, category_code="space_walk"), headers=owner["auth"]
        )
        # an unknown code is refused like a turned-off one: not open for new gigs
        assert bad.status_code == 422 and bad.json()["code"] == "CATEGORY_CLOSED"


def test_area_label_that_looks_like_an_address_is_rejected() -> None:
    """BR-06: the area label is public, so no door number, street, PIN or phone in it."""
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        resp = client.post(
            "/v1/jobs",
            json=_job_body(lat, lng, area_label="12, 5th Cross, Indiranagar"),
            headers=owner["auth"],
        )
        assert resp.status_code == 422 and resp.json()["code"] == "AREA_TOO_EXACT"
        assert _post(client, owner, lat, lng, area_label="Koramangala 5th Block")


# ---------------------------------------------------------------- feed
def test_feed_shows_nearby_jobs_today_first_without_address() -> None:
    lat, lng = _spot()
    soon = datetime.now(UTC) + timedelta(hours=3)
    with _client() as client:
        owner = _user(client, "Kavya Client")
        near_normal = _post(client, owner, lat + 0.002, lng)  # ~220 m away
        far_today = _post(
            client,
            owner,
            lat + 0.02,
            lng,
            urgency="today",  # ~2.2 km away, but TODAY
            starts_at=soon.isoformat(),
            ends_at=(soon + timedelta(hours=4)).isoformat(),
        )
        out_of_range = _post(client, owner, lat + 0.2, lng)  # ~22 km away
        viewer = _user(client, "Arun Freelancer")
        feed = client.get(
            "/v1/jobs", params={"lat": lat, "lng": lng, "radius_km": 5}, headers=viewer["auth"]
        ).json()
    # Old jobs from earlier runs can sit near this random spot, so check OUR jobs only
    # (this used to be an exact-list assert, which made the test flaky as the DB grew).
    mine = {near_normal, far_today, out_of_range}
    ids = [i["job_id"] for i in feed["items"] if i["job_id"] in mine]
    assert ids == [far_today, near_normal]  # TODAY outranks distance; 22 km is excluded
    assert out_of_range not in ids
    item = next(i for i in feed["items"] if i["job_id"] == near_normal)
    # Measured from the gig's approximate point (maps M5), up to 0.4 km from the pin.
    assert item["distance_km"] == pytest.approx(0.2, abs=0.45)
    assert item["client_name"] == "Kavya Client" and item["client_verified"] is True
    # F2.1: the poster's id, so the app can load their public card (photo) once per poster
    assert item["client_id"] == owner["user_id"]
    assert "address" not in item and "lat" not in item  # no position in the feed at all


def test_feed_search_looks_in_title_details_area_and_category() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        desk = _post(client, owner, lat, lng)
        sofa = _post(
            client,
            owner,
            lat,
            lng,
            title="Carry a sofa upstairs",
            description="Two floors, no lift. 50% paid before you start.",
            area_label="Koramangala",
        )
        viewer = _user(client, "Arun Freelancer")

        def found(q: str) -> set[str]:
            params: dict[str, Any] = {"lat": lat, "lng": lng, "radius_km": 1, "limit": 50, "q": q}
            resp = client.get("/v1/jobs", params=params, headers=viewer["auth"])
            assert resp.status_code == 200, resp.text
            return {i["job_id"] for i in resp.json()["items"]} & {desk, sofa}

        assert found("SOFA") == {sofa}  # title, any case
        assert found("guests") == {desk}  # details
        assert found("koramangala sofa") == {sofa}  # every word, in any order and field
        assert found("indiranagar sofa") == set()
        assert found("event") == {desk, sofa}  # category name "Event Staff"
        assert found("50%") == {sofa} and found("%") == {sofa}  # a real percent sign
        assert found("   ") == {desk, sofa}  # only spaces: no search
        too_long = client.get("/v1/jobs", params={"q": "x" * 81}, headers=viewer["auth"])
        assert too_long.status_code == 422


def test_feed_cursor_pages_without_duplicates() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        posted = {_post(client, owner, lat + i * 0.001, lng) for i in range(5)}
        viewer = _user(client, "Arun Freelancer")
        seen: list[str] = []
        cursor = None
        for _ in range(50):  # leftover jobs nearby may add pages; ours must all appear once
            params: dict[str, Any] = {"lat": lat, "lng": lng, "radius_km": 2, "limit": 2}
            if cursor:
                params["cursor"] = cursor
            page = client.get("/v1/jobs", params=params, headers=viewer["auth"]).json()
            seen += [i["job_id"] for i in page["items"]]
            cursor = page["next_cursor"]
            if not cursor:
                break
    assert len(seen) == len(set(seen))  # no job twice across pages (the cursor's job)
    assert {j for j in seen if j in posted} == posted


def test_feed_uses_gist_index_with_20k_jobs() -> None:
    """Doc 10 Phase 2: "verify GiST plan with 20k seeded jobs".

    With a few hundred rows the planner rightly scans; the index only matters at scale. So we
    insert 20,000 open jobs spread over ~50 km of Bengaluru inside a transaction, ANALYZE,
    read the plan of the real feed query, then ROLL BACK: nothing is left behind.
    """
    import asyncpg

    async def plan() -> str:
        conn = await asyncpg.connect(_dsn(), timeout=10)
        tx = conn.transaction()
        await tx.start()
        try:
            client_id = await conn.fetchval("SELECT id FROM identity.users LIMIT 1")
            await conn.execute(
                """
                INSERT INTO jobs.jobs (id, client_id, category_code, city_code, title,
                    description, pay_amount_paise, pay_unit, starts_at, ends_at, location,
                    area_label, address_enc)
                SELECT gen_random_uuid(), $1, 'delivery', 'BLR', 'Seeded delivery job',
                    'Seeded for the GiST plan check', 50000, 'fixed',
                    now() + interval '1 day', now() + interval '1 day 4 hours',
                    ST_SetSRID(ST_MakePoint(77.35 + random() * 0.5, 12.75 + random() * 0.5),
                               4326)::geography,
                    'Seed', decode('00', 'hex')
                FROM generate_series(1, 20000)
                """,
                client_id,
            )
            await conn.execute("ANALYZE jobs.jobs")
            rows = await conn.fetch(
                """
                EXPLAIN SELECT id FROM jobs.jobs
                WHERE status = 'open' AND ends_at > now() AND ST_DWithin(
                    location, ST_SetSRID(ST_MakePoint(77.6, 12.97), 4326)::geography, 3000)
                """
            )
            return " | ".join(r[0] for r in rows)
        finally:
            await tx.rollback()
            await conn.close()

    query_plan = asyncio.run(plan())
    assert "jobs_open_geo" in query_plan, query_plan
    leftovers = _sql("select count(*) as n from jobs.jobs where title = 'Seeded delivery job'")
    assert leftovers[0]["n"] == 0  # rolled back


# ---------------------------------------------------------------- apply (BR-02, 03, 04)
def test_apply_gates_kyc_police_duplicate_and_own_job() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        event = _post(client, owner, lat, lng)
        tuition = _post(
            client, owner, lat, lng, category_code="tuition", title="Maths tuition, class 8"
        )

        unverified = _user(client, "Unverified", kyc=False)
        r = _apply(client, unverified, event)
        assert r.status_code == 403 and r.json()["code"] == "KYC_REQUIRED"

        no_police = _user(client, "No Police Check")
        r = _apply(client, no_police, tuition)
        assert r.status_code == 403 and r.json()["code"] == "POLICE_CHECK_REQUIRED"

        cleared = _user(client, "Cleared Tutor", police=True)
        assert _apply(client, cleared, tuition).status_code == 201

        assert _apply(client, no_police, event).status_code == 201
        dup = _apply(client, no_police, event)
        assert dup.status_code == 409  # BR-04: once per job
        assert dup.json()["code"] == "ALREADY_APPLIED"  # F2.2: the app shows a precise message

        own = _apply(client, owner, event)
        assert own.status_code == 422 and "own job" in own.json()["detail"]
        assert own.json()["code"] == "OWN_JOB"

        listing = client.get(f"/v1/jobs/{event}/applications", headers=owner["auth"]).json()
        assert [a["display_name"] for a in listing] == ["No Police Check"]
        stranger = client.get(f"/v1/jobs/{event}/applications", headers=cleared["auth"])
        assert stranger.status_code == 403 and stranger.json()["code"] == "NOT_JOB_OWNER"


# ---------------------------------------------------------------- accept (BR-05) + concurrency
def test_two_clients_accepting_the_last_slot_at_once_one_gets_slots_full() -> None:
    """Doc 10 Phase 2 exit check. The FOR UPDATE row lock serialises the two accepts."""
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng, slots=1)
        a1 = _apply(client, _user(client, "Applicant One"), job_id).json()["application_id"]
        a2 = _apply(client, _user(client, "Applicant Two"), job_id).json()["application_id"]

        jobs = client.app.state.jobs
        start = threading.Barrier(2)
        results: list[str] = []

        def accept(app_id: str) -> None:
            start.wait()  # both threads hit the database at the same moment
            try:
                jobs.accept()(ApplicationCmd(uuid.UUID(app_id), uuid.UUID(owner["user_id"])))
                results.append("accepted")
            except SlotsFull:
                results.append("SLOTS_FULL")

        threads = [threading.Thread(target=accept, args=(a,)) for a in (a1, a2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=10)

    assert sorted(results) == ["SLOTS_FULL", "accepted"]
    job = _sql("select status, filled_slots from jobs.jobs where id = $1", uuid.UUID(job_id))[0]
    assert (job["status"], job["filled_slots"]) == ("filled", 1)
    statuses = sorted(
        r["status"]
        for r in _sql("select status from jobs.applications where job_id = $1", uuid.UUID(job_id))
    )
    assert statuses == ["accepted", "pending"]


def test_accept_decline_and_only_the_owner_decides() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng, slots=2)
        one = _user(client, "Applicant One")
        two = _user(client, "Applicant Two")
        a1 = _apply(client, one, job_id).json()["application_id"]
        a2 = _apply(client, two, job_id).json()["application_id"]

        hijack = client.post(f"/v1/applications/{a1}/accept", headers=two["auth"])
        assert hijack.status_code == 403 and hijack.json()["code"] == "NOT_JOB_OWNER"
        ok = client.post(f"/v1/applications/{a1}/accept", headers=owner["auth"])
        assert ok.status_code == 200 and ok.json()["status"] == "accepted"
        declined = client.post(f"/v1/applications/{a2}/decline", headers=owner["auth"])
        assert declined.json()["status"] == "declined"

        tracker = client.get("/v1/me/applications", headers=one["auth"]).json()
        assert tracker[0]["status"] == "accepted" and tracker[0]["job_id"] == job_id
        mine = client.get("/v1/me/jobs", headers=owner["auth"]).json()
        posted = next(m for m in mine if m["job_id"] == job_id)
        assert (posted["filled_slots"], posted["interested"]) == (1, 2)
        # U2: one accepted, one declined -> nothing left to review, nothing unlocked yet
        assert (posted["pending"], posted["unlocked"]) == (0, 0)
        assert posted["area_label"] and "address" not in posted


def test_my_jobs_counts_what_still_needs_a_decision() -> None:
    """U2: the client's home says '2 people want ...' from `pending`, not from `interested`."""
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng, slots=3)
        apps = [
            _apply(client, _user(client, f"Applicant {n}"), job_id).json()["application_id"]
            for n in range(3)
        ]
        client.post(f"/v1/applications/{apps[0]}/accept", headers=owner["auth"])
        mine = client.get("/v1/me/jobs", headers=owner["auth"]).json()
        posted = next(m for m in mine if m["job_id"] == job_id)
        assert (posted["interested"], posted["pending"], posted["filled_slots"]) == (3, 2, 1)
        assert posted["unlocked"] == 0
        # Marking one unlocked (as a paid unlock does) shows up in `unlocked`.
        _sql(
            "update jobs.applications set unlocked_at = now(), status = 'unlocked' where id = $1",
            uuid.UUID(apps[0]),
        )
        mine = client.get("/v1/me/jobs", headers=owner["auth"]).json()
        posted = next(m for m in mine if m["job_id"] == job_id)
        assert (posted["pending"], posted["unlocked"]) == (2, 1)


def test_apply_to_full_or_closed_job_gives_a_precise_code() -> None:
    """F2.2: the app turns each refusal into a message with a fix, so codes must be exact."""
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        full = _post(client, owner, lat, lng, slots=1)
        first = _user(client, "First Applicant")
        app_id = _apply(client, first, full).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        late = _user(client, "Late Applicant")
        r = _apply(client, late, full)
        assert r.status_code == 409 and r.json()["code"] == "SLOTS_FULL"

        closed = _post(client, owner, lat, lng)
        client.post(f"/v1/jobs/{closed}/cancel", json={}, headers=owner["auth"])
        r = _apply(client, late, closed)
        assert r.status_code == 409 and r.json()["code"] == "JOB_NOT_OPEN"


# ---------------------------------------------------------------- address reveal (BR-06)
def test_exact_address_only_for_client_and_unlocked_freelancer() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng)
        free = _user(client, "Arun Freelancer")
        app_id = _apply(client, free, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])

        before = client.get(f"/v1/jobs/{job_id}", headers=free["auth"]).json()
        assert before["my_application_status"] == "accepted"
        assert (before["address_revealed"], before["address"], before["lat"]) == (False, None, None)

        mine = client.get(f"/v1/jobs/{job_id}", headers=owner["auth"]).json()
        assert mine["is_mine"] and mine["address"].startswith("#12, 100 Feet Road")

        # Payments marks the application unlocked after a verified webhook (Phase 3).
        _sql("update jobs.applications set status = 'unlocked' where id = $1", uuid.UUID(app_id))
        after = client.get(f"/v1/jobs/{job_id}", headers=free["auth"]).json()
    assert after["address_revealed"] is True
    assert after["address"].startswith("#12, 100 Feet Road") and after["lat"] == pytest.approx(lat)


# ---------------------------------------------------------------- lifecycle through the DB trigger
def test_withdraw_reopens_filled_job_and_complete_passes_db_trigger() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng, slots=1)
        free = _user(client, "Arun Freelancer")
        app_id = _apply(client, free, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        assert (
            _sql("select status from jobs.jobs where id = $1", uuid.UUID(job_id))[0]["status"]
            == "filled"
        )

        withdrawn = client.post(f"/v1/applications/{app_id}/withdraw", headers=free["auth"])
        assert withdrawn.json()["status"] == "withdrawn"
        assert (
            _sql("select status, filled_slots from jobs.jobs where id = $1", uuid.UUID(job_id))[0][
                "status"
            ]
            == "open"
        )

        # complete() goes open -> in_progress -> completed; the trigger only allows single
        # steps, so the repository must replay both.
        begin(job_id)
        done = client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"])
        assert done.status_code == 200 and done.json()["status"] == "completed"


def test_a_completed_gig_is_saved_with_the_people_who_did_it() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner, free = _user(client, "Kavya Client"), _user(client, "Arun Freelancer")
        job_id = _post(client, owner, lat, lng)
        app_id = _apply(client, free, job_id).json()["application_id"]
        client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"])
        begin(job_id)
        assert client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"]).is_success
    job = _sql("select status, filled_slots from jobs.jobs where id = $1", uuid.UUID(job_id))[0]
    assert (job["status"], job["filled_slots"]) == ("completed", 1)


def test_cancel_sets_timestamp_and_emits_event() -> None:
    lat, lng = _spot()
    with _client() as client:
        owner = _user(client, "Kavya Client")
        job_id = _post(client, owner, lat, lng)
        resp = client.post(
            f"/v1/jobs/{job_id}/cancel", json={"reason": "plans_changed"}, headers=owner["auth"]
        )
        assert resp.json()["status"] == "cancelled"
        again = client.post(f"/v1/jobs/{job_id}/cancel", json={}, headers=owner["auth"])
        assert again.status_code == 409 and again.json()["code"] == "ILLEGAL_TRANSITION"
    row = _sql("select cancelled_at from jobs.jobs where id = $1", uuid.UUID(job_id))[0]
    assert row["cancelled_at"] is not None
    events = [
        r["event_type"]
        for r in _sql(
            "select event_type from ops.outbox where aggregate_id = $1 order by seq",
            uuid.UUID(job_id),
        )
    ]
    assert events == ["JobPosted", "JobCancelled"]


def test_jobs_endpoints_require_login() -> None:
    with _client() as client:
        assert client.get("/v1/jobs").status_code == 401
        assert client.post("/v1/jobs", json={}).status_code == 401
        assert client.get("/v1/me/applications").status_code == 401
