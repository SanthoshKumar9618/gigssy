"""Phase 2c: BR-17 expiry sweep. "Jobs expire at start time if no slot was filled."

Pure domain rules first (no DB), then the real sweep on Postgres: it expires the right jobs,
cancels pending applications, tells the client, is safe to run twice, and loses to a
concurrent accept (the row lock + re-check in the aggregate).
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
from gigssy.modules.jobs.application.use_cases import ExpireDueJobs
from gigssy.modules.jobs.domain.models import ApplicationStatus, Job, JobStatus
from gigssy.shared.kernel import Money, new_id
from tests.legal_helper import accept_terms

T0 = datetime(2026, 12, 5, 9, 0, tzinfo=UTC)


def _job(slots: int = 1) -> Job:
    return Job(
        new_id(), new_id(), "event_staff", Money.rupees(600), slots, T0, T0 + timedelta(hours=4)
    )


# ---------------------------------------------------------------- domain (no DB)
def test_open_unfilled_job_expires_at_start_and_cancels_pending() -> None:
    job = _job()
    app = job.add_application(new_id(), new_id())
    assert not job.expire(T0 - timedelta(minutes=1))  # not yet started
    assert job.status is JobStatus.OPEN

    assert job.expire(T0)
    assert job.status is JobStatus.EXPIRED
    assert job.applications[app.id].status is ApplicationStatus.CANCELLED
    (event,) = [e for e in job.pull_events() if e.type == "JobExpired"]
    assert event.payload["cancelled_application_ids"] == str(app.id)
    assert not job.expire(T0 + timedelta(hours=1))  # already expired: no-op


def test_job_with_any_filled_slot_never_expires() -> None:
    job = _job(slots=2)
    app = job.add_application(new_id(), new_id())
    job.accept(app.id, job.client_id, T0 - timedelta(hours=1))  # 1 of 2 slots taken, still open
    assert job.status is JobStatus.OPEN
    assert not job.expire(T0 + timedelta(hours=1))
    assert job.status is JobStatus.OPEN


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
        return bool(_sql("select to_regclass('jobs.jobs_due_expiry') is not null as ok")[0]["ok"])
    except Exception:
        return False


needs_db = pytest.mark.skipif(
    not _db_ready(), reason="no Postgres at migration 0003 (run: alembic upgrade head)"
)


def _client() -> Any:
    from fastapi.testclient import TestClient

    from gigssy.main import create_app

    return TestClient(create_app(replace(get_settings(), app_env="test")))


def _user(client: Any, name: str) -> dict[str, Any]:
    phone = f"+9194{random.randint(0, 99_999_999):08d}"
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


def _post(client: Any, owner: dict[str, Any], slots: int = 1) -> str:
    start = datetime.now(UTC) + timedelta(hours=2)
    lat, lng = round(random.uniform(-30, -20), 5), round(random.uniform(55, 65), 5)
    r = client.post(
        "/v1/jobs",
        json={
            "category_code": "event_staff",
            "title": "Stage crew for evening show",
            "description": "Move props and chairs between acts.",
            "pay_amount_paise": 80000,
            "slots": slots,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=4)).isoformat(),
            "lat": lat,
            "lng": lng,
            "area_label": "Koramangala",
            "address": "#4, 80 Feet Road, Koramangala, Bengaluru 560034",
        },
        headers=owner["auth"],
    )
    assert r.status_code == 201, r.text
    job_id: str = r.json()["job_id"]
    return job_id


def _apply(client: Any, who: dict[str, Any], job_id: str) -> str:
    r = client.post(f"/v1/jobs/{job_id}/applications", json={"note": "Free"}, headers=who["auth"])
    assert r.status_code == 201, r.text
    app_id: str = r.json()["application_id"]
    return app_id


def _start_in_past(job_id: str) -> None:
    """Pretend the start time passed (ends_at moves too, so CHECK ends_at > starts_at holds)."""
    _sql(
        "update jobs.jobs set starts_at = now() - interval '10 minutes', "
        "ends_at = now() + interval '3 hours' where id = $1",
        uuid.UUID(job_id),
    )


def _status(table: str, row_id: str) -> str:
    rows = _sql(f"select status from jobs.{table} where id = $1", uuid.UUID(row_id))
    status: str = rows[0]["status"]
    return status


@needs_db
def test_sweep_expires_only_unfilled_started_jobs_and_tells_client() -> None:
    with _client() as client:
        owner, worker = _user(client, "Owner Omkar"), _user(client, "Worker Wani")
        unfilled = _post(client, owner)
        pending = _apply(client, worker, unfilled)
        partly = _post(client, owner, slots=2)  # one of two slots filled: must stay open
        hired = _apply(client, worker, partly)
        assert client.post(f"/v1/applications/{hired}/accept", headers=owner["auth"]).is_success
        future = _post(client, owner)  # not started yet: must stay open
        for job_id in (unfilled, partly):
            _start_in_past(job_id)

        # Drain like the worker does (it runs every few minutes): old test jobs whose start
        # time has passed may fill the first batch, so sweep until nothing is due.
        sweep = client.app.state.jobs.expire_due()
        total = 0
        while (n := sweep()) > 0:
            total += n
        assert total >= 1
        assert _status("jobs", unfilled) == "expired"
        assert _status("applications", pending) == "cancelled"
        assert _status("jobs", partly) == "open" and _status("jobs", future) == "open"

        client.app.state.jobs.expire_due()()  # second sweep: must not touch it again
        events = _sql(
            "select count(*) as n from ops.outbox where event_type = 'JobExpired' "
            "and aggregate_id = $1",
            uuid.UUID(unfilled),
        )
        assert events[0]["n"] == 1  # second sweep added nothing for this job

        client.app.state.container.relay.drain()
        inbox = client.get("/v1/inbox", headers=owner["auth"]).json()["items"]
        expired = [i for i in inbox if i["type"] == "job_expired"]
        assert len(expired) == 1 and expired[0]["data"]["job_id"] == unfilled


@needs_db
def test_accept_that_lands_first_beats_the_sweep() -> None:
    """The finder saw the job as due, but a client accepted before the sweep took the row
    lock. The aggregate re-checks under the lock, so the job stays filled."""
    with _client() as client:
        owner, worker = _user(client, "Owner Ola"), _user(client, "Worker Wren")
        job_id = _post(client, owner)
        app_id = _apply(client, worker, job_id)
        _start_in_past(job_id)

        class StaleFinder:  # what the SELECT returned a moment before the accept
            def due_for_expiry(self, now: datetime, limit: int) -> list[uuid.UUID]:
                return [uuid.UUID(job_id)]

        assert client.post(f"/v1/applications/{app_id}/accept", headers=owner["auth"]).is_success
        jobs = client.app.state.jobs
        sweep = ExpireDueJobs(jobs._uow, StaleFinder(), jobs.clock)
        assert sweep() == 0
        assert _status("jobs", job_id) == "filled"
        assert _status("applications", app_id) == "accepted"
