"""Phase 4b: ratings (BR-16) and no-show strikes (BR-15).

* Ratings: only after completion, within 72 h, only the other side, once per person per gig;
  the profile average and count follow (recomputed in Identity from Reviews).
* jobs_done follows completed gigs; both sides get a "rate your gig" inbox item.
* No-shows: 1 = strike; 2 in 30 days = 7-day apply ban (still logged in, can't apply);
  3 = flagged into the staff reports queue. A redelivered event counts once.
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
        return bool(_sql("select to_regclass('safety.strikes') is not null as ok")[0]["ok"])
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0009")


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


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9188{random.randint(0, 99_999_999):08d}"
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


def _relay(client: Any) -> None:
    client.app.state.container.relay.drain()


def _job(client: Any, owner: dict[str, Any], starts_in: timedelta = timedelta(days=1)) -> str:
    start = datetime.now(UTC) + starts_in
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": "delivery",
            "title": "Move boxes to the van",
            "description": "Six boxes, ground floor.",
            "pay_amount_paise": 50000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "lat": -20.5,
            "lng": 65.5,
            "area_label": "BTM Layout",
            "address": "#11, 2nd Stage, BTM Layout, Bengaluru 560076",
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def _hire_and_unlock(
    client: Any, owner: dict[str, Any], worker: dict[str, Any], job_id: str
) -> str:
    app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"]).json()
    client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
    order = client.post(
        "/v1/unlocks", json={"application_id": app["application_id"]}, headers=worker["auth"]
    ).json()
    gw = client.app.state.payments.gateways.get("fake")
    body, sig = gw.capture(order["gateway_order_id"], order["amount_paise"])
    client.post("/v1/webhooks/fake", content=body, headers={"X-Razorpay-Signature": sig})
    _relay(client)
    app_id: str = app["application_id"]
    return app_id


def _rate(client: Any, who: dict[str, Any], job_id: str, ratee: dict[str, Any], stars: int) -> Any:
    return client.post(
        f"/v1/jobs/{job_id}/ratings",
        json={"ratee_id": ratee["user_id"], "stars": stars, "comment": "on time"},
        headers=who["auth"],
    )


def test_ratings_after_completion_update_profiles() -> None:
    with _client() as client:
        owner, worker, stranger = (
            _user(client, "Client Hema"),
            _user(client, "Worker Arun"),
            _user(client, "Nosy Nia"),
        )
        job_id = _job(client, owner)
        _hire_and_unlock(client, owner, worker, job_id)

        early = _rate(client, owner, job_id, worker, 5)
        assert early.status_code == 403 and early.json()["code"] == "NOT_RATEABLE"  # not completed

        assert client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"]).is_success
        _relay(client)  # GigCompleted -> jobs_done + "rate your gig" to both sides
        for who in (owner, worker):
            types = [
                i["type"] for i in client.get("/v1/inbox", headers=who["auth"]).json()["items"]
            ]
            assert "rate_gig" in types
        assert client.get(f"/v1/jobs/{job_id}/ratings/pending", headers=owner["auth"]).json()[
            "ratee_ids"
        ] == [worker["user_id"]]

        assert _rate(client, owner, job_id, worker, 5).status_code == 201
        again = _rate(client, owner, job_id, worker, 1)
        assert again.status_code == 409 and again.json()["code"] == "ALREADY_RATED"
        assert _rate(client, worker, job_id, owner, 4).status_code == 201
        assert _rate(client, stranger, job_id, owner, 1).status_code == 403  # not on this gig
        assert _rate(client, owner, job_id, worker, 9).status_code == 422
        _relay(client)  # RatingSubmitted -> Identity recomputes

        card = client.get(f"/v1/users/{worker['user_id']}/public").json()
        assert (card["rating_avg"], card["rating_count"], card["jobs_done"]) == (5.0, 1, 1)
        listed = client.get(
            f"/v1/users/{worker['user_id']}/ratings", headers=stranger["auth"]
        ).json()
        assert listed["average"] == 5.0 and listed["items"][0]["rater_name"] == "Client Hema"
        assert (
            client.get(f"/v1/jobs/{job_id}/ratings/pending", headers=owner["auth"]).json()[
                "ratee_ids"
            ]
            == []
        )


def test_rating_window_closes_after_72_hours() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Leela"), _user(client, "Worker Manoj")
        job_id = _job(client, owner)
        _hire_and_unlock(client, owner, worker, job_id)
        client.post(f"/v1/jobs/{job_id}/complete", headers=owner["auth"])
        _sql(
            "update jobs.jobs set completed_at = now() - interval '73 hours' where id = $1",
            uuid.UUID(job_id),
        )
        late = _rate(client, owner, job_id, worker, 4)
        assert late.status_code == 409


def _no_show(client: Any, freelancer: dict[str, Any]) -> str:
    """A gig that started an hour ago; the client marks the freelancer as a no-show."""
    owner = _user(client, "Client Waiting")
    job_id = _job(client, owner)
    app_id = _hire_and_unlock(client, owner, freelancer, job_id)
    _sql(
        "update jobs.jobs set starts_at = now() - interval '1 hour', "
        "ends_at = now() + interval '1 hour' where id = $1",
        uuid.UUID(job_id),
    )
    r = client.post(
        f"/v1/jobs/{job_id}/no-show", json={"application_id": app_id}, headers=owner["auth"]
    )
    assert r.is_success, r.text
    _relay(client)
    return app_id


def test_two_no_shows_ban_applying_three_go_to_review() -> None:
    with _client() as client:
        flaky = _user(client, "Flaky Farhan")
        first = _no_show(client, flaky)
        # Redelivery of the same event: still one strike
        client.app.state.safety.on_no_show_recorded(
            DomainEvent(
                "NoShowRecorded",
                uuid.uuid4(),
                {
                    "application_id": first,
                    "freelancer_id": flaky["user_id"],
                    "job_id": str(uuid.uuid4()),
                },
            )
        )
        strikes = _sql(
            "select count(*) as n from safety.strikes where user_id = $1",
            uuid.UUID(flaky["user_id"]),
        )
        assert strikes[0]["n"] == 1

        other_owner = _user(client, "Client Next")
        job_id = _job(client, other_owner)
        assert (
            client.post(
                f"/v1/jobs/{job_id}/applications", json={}, headers=flaky["auth"]
            ).status_code
            == 201
        )

        _no_show(client, flaky)  # second in 30 days -> 7-day apply ban
        new_job = _job(client, other_owner)
        banned = client.post(f"/v1/jobs/{new_job}/applications", json={}, headers=flaky["auth"])
        assert banned.status_code == 403 and banned.json()["code"] == "APPLY_BANNED"
        types = [i["type"] for i in client.get("/v1/inbox", headers=flaky["auth"]).json()["items"]]
        assert "apply_banned" in types and "no_show" in types
        assert client.get("/v1/me", headers=flaky["auth"]).status_code == 200  # not suspended

        _sql(
            "update safety.apply_bans set until = now() - interval '1 minute' where user_id = $1",
            uuid.UUID(flaky["user_id"]),
        )
        _no_show(client, flaky)  # third -> into the staff reports queue
        flagged = _sql(
            "select reason, details from safety.reports where reported_user_id = $1",
            uuid.UUID(flaky["user_id"]),
        )
        assert [r["reason"] for r in flagged] == ["no_show"] and "needs review" in flagged[0][
            "details"
        ]


def test_no_show_on_a_full_job_reopens_it() -> None:
    """Regression (found in Phase 4b): a no-show freed the slot but left the job 'filled',
    which broke the DB rule "filled => every slot taken"."""
    from gigssy.modules.jobs.domain.models import Job, JobStatus
    from gigssy.shared.kernel import Money, new_id

    start = datetime(2026, 12, 5, 9, 0, tzinfo=UTC)
    job = Job(
        new_id(), new_id(), "delivery", Money.rupees(500), 1, start, start + timedelta(hours=2)
    )
    app = job.add_application(new_id(), new_id())
    job.accept(app.id, job.client_id, start - timedelta(hours=1))
    job.mark_unlocked(app.id, start - timedelta(minutes=50))
    assert job.status is JobStatus.FILLED
    job.record_no_show(app.id, job.client_id, start + timedelta(minutes=31))
    assert (job.status, job.filled_slots) == (JobStatus.OPEN, 0)


def _no_shows_ready() -> bool:
    return bool(
        _sql(
            "select count(*) as n from information_schema.columns "
            "where table_schema = 'safety' and table_name = 'strikes' and column_name = 'voided_at'"
        )[0]["n"]
    )


@pytest.mark.skipif(not _db_ready() or not _no_shows_ready(), reason="needs migration 0013")
def test_voiding_a_disputed_no_show_ends_the_ban_and_is_audited() -> None:
    from tests.test_safety import _user as _staff_user

    with _client() as client:
        worker = _user(client, "Disputed Dev")
        admin = _staff_user(client, "Admin Aru", "admin")
        reviewer = _staff_user(client, "Rev Rina", "reviewer")
        _no_show(client, worker)
        _no_show(client, worker)  # two in 30 days -> banned
        uid = uuid.UUID(worker["user_id"])

        listed = client.get(
            "/admin/v1/no-shows", params={"user_id": worker["user_id"]}, headers=reviewer["auth"]
        ).json()
        assert len(listed) == 2 and {r["strikes_30d"] for r in listed} == {2}
        assert all(r["ban_until"] for r in listed)
        strike = listed[0]["strike_id"]

        # Reviewers can look but not act; a note is required.
        url = f"/admin/v1/no-shows/{strike}/void"
        assert (
            client.post(url, json={"note": "client admitted"}, headers=reviewer["auth"]).status_code
            == 403
        )
        assert client.post(url, json={"note": ""}, headers=admin["auth"]).status_code == 422

        r = client.post(url, json={"note": "client admitted a mix-up"}, headers=admin["auth"])
        assert r.status_code == 200, r.text
        assert r.json()["strikes_30d"] == 1 and r.json()["ban_lifted"] is True
        assert client.post(url, json={"note": "again"}, headers=admin["auth"]).status_code == 409

        # The worker can apply again and is told why.
        _relay(client)
        job_id = _job(client, _user(client, "Client After"))
        assert (
            client.post(
                f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"]
            ).status_code
            == 201
        )
        inbox = client.get("/v1/inbox", headers=worker["auth"]).json()["items"]
        voided = [i for i in inbox if i["type"] == "no_show_voided"]
        assert voided and "apply for gigs again" in voided[0]["body"]

        # Lists split counted / voided; the audit row keeps the note.
        params = {"user_id": worker["user_id"], "status": "voided"}
        gone = client.get("/admin/v1/no-shows", params=params, headers=reviewer["auth"]).json()
        assert [g["strike_id"] for g in gone] == [strike] and gone[0]["void_note"]
        audit = _sql(
            "select data from ops.audit_log where action = 'no_show.void' and entity_id = $1",
            uid,
        )
        assert len(audit) == 1 and "mix-up" in str(audit[0]["data"])
