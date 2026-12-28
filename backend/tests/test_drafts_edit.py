"""Redesign 6.4: gig drafts and editing a posted gig.

* A draft may be half empty, belongs to one person, is encrypted, and is replaced by a second
  save. Posting the gig deletes it in the same transaction; 30 days without a save does too.
* A gig can be edited by its client until someone is accepted or it starts. People waiting for
  an answer hear about new pay or a new time, and about nothing else.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.jobs.domain.models import (
    GigLocked,
    Job,
    JobEdit,
    NotJobOwner,
    StartPassed,
    Urgency,
)
from gigssy.modules.jobs.infra.drafts import MAX_DRAFTS
from gigssy.shared.kernel import DomainError, Money
from gigssy.workers.retention import RULES, delete_sql
from tests.test_ratings_noshows import _client, _job, _relay, _sql, _user

NOW = datetime(2026, 12, 23, 6, 0, tzinfo=UTC)  # 11:30 in India


# ---------------------------------------------------------------- the rule, no database
def _open_gig(**more: Any) -> Job:
    fields: dict[str, Any] = {
        "id": uuid.uuid4(),
        "client_id": uuid.uuid4(),
        "category": "delivery",
        "city_code": "BLR",
        "title": "Move boxes",
        "pay": Money(50_000),
        "slots": 2,
        "starts_at": NOW + timedelta(days=1),
        "ends_at": NOW + timedelta(days=1, hours=2),
        "area_label": "BTM Layout",
    }
    return Job(**(fields | more))


def test_only_the_client_and_only_before_the_start() -> None:
    job = _open_gig()
    with pytest.raises(NotJobOwner):
        job.edit(uuid.uuid4(), JobEdit(title="Other title"), NOW)
    with pytest.raises(GigLocked):
        job.edit(job.client_id, JobEdit(title="Other title"), job.starts_at)
    with pytest.raises(StartPassed):
        job.edit(job.client_id, JobEdit(starts_at=NOW - timedelta(hours=1)), NOW)
    with pytest.raises(DomainError):
        job.edit(job.client_id, JobEdit(ends_at=job.starts_at), NOW)
    assert job.title == "Move boxes"


def test_today_label_follows_the_indian_day_and_a_boost_stays() -> None:
    job = _open_gig()
    # 18:00 UTC is 23:30 in India: still today. An hour later it is tomorrow there.
    late = JobEdit(starts_at=NOW.replace(hour=18), ends_at=NOW.replace(hour=20))
    job.edit(job.client_id, late, NOW)
    assert job.urgency is Urgency.TODAY
    job.edit(job.client_id, JobEdit(starts_at=NOW.replace(hour=19)), NOW)
    assert job.urgency is Urgency.NORMAL
    boosted = _open_gig(urgency=Urgency.URGENT)
    boosted.edit(boosted.client_id, JobEdit(starts_at=NOW + timedelta(hours=2)), NOW)
    assert boosted.urgency is Urgency.URGENT  # it was paid for


# ---------------------------------------------------------------- over the API
def _db_ready() -> bool:
    try:
        return bool(_sql("select to_regclass('jobs.job_drafts') is not null as ok")[0]["ok"])
    except Exception:
        return False


needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres at migration 0025")
ADDRESS = "#77, Secret Lane, BTM Layout"


def _save(client: Any, who: dict[str, Any], draft_id: str, step: int = 1, **form: Any) -> Any:
    return client.put(
        f"/v1/me/job-drafts/{draft_id}", json={"step": step, "form": form}, headers=who["auth"]
    )


def _drafts(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = client.get("/v1/me/job-drafts", headers=who["auth"]).json()
    return rows


def _edit(client: Any, who: dict[str, Any], job_id: str, **change: Any) -> Any:
    return client.patch(f"/v1/jobs/{job_id}", json=change, headers=who["auth"])


def _changes(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
    return [i for i in items if i["type"] == "job_changed"]


@needs_db
def test_a_draft_is_private_encrypted_and_saved_in_place() -> None:
    with _client() as client:
        owner, other = _user(client, "Client Hema"), _user(client, "Client Kala")
        draft = str(uuid.uuid4())
        assert _save(client, owner, draft).status_code == 200  # an empty form is fine
        assert _save(client, owner, draft, 2, title="Desk", address=ADDRESS).status_code == 200
        [got] = _drafts(client, owner)
        assert (got["step"], got["form"]["title"], got["form"]["address"]) == (2, "Desk", ADDRESS)

        assert _drafts(client, other) == []
        assert _save(client, other, draft, title="Mine now").status_code == 404
        client.delete(f"/v1/me/job-drafts/{draft}", headers=other["auth"])
        assert _drafts(client, owner)[0]["form"]["title"] == "Desk"

        raw = _sql("select form_enc from jobs.job_drafts where id = $1", uuid.UUID(draft))
        assert b"Secret Lane" not in bytes(raw[0]["form_enc"])

        for _ in range(2):  # deleting again is fine
            r = client.delete(f"/v1/me/job-drafts/{draft}", headers=owner["auth"])
            assert r.status_code == 204
        assert _drafts(client, owner) == []


@needs_db
def test_at_most_ten_drafts_but_a_saved_one_can_always_be_saved_again() -> None:
    with _client() as client:
        owner = _user(client, "Client Hema")
        ids = [str(uuid.uuid4()) for _ in range(MAX_DRAFTS)]
        assert {_save(client, owner, i).status_code for i in ids} == {200}
        full = _save(client, owner, str(uuid.uuid4()))
        assert (full.status_code, full.json()["code"]) == (409, "DRAFTS_FULL")
        assert _save(client, owner, ids[0], title="Again").status_code == 200
        assert _drafts(client, owner)[0]["draft_id"] == ids[0]  # newest first


@needs_db
def test_posting_deletes_the_draft_and_a_refused_post_keeps_it() -> None:
    with _client() as client:
        owner = _user(client, "Client Hema")
        draft = str(uuid.uuid4())
        _save(client, owner, draft, 3, title="Move boxes to the van")
        start = datetime.now(UTC) + timedelta(days=1)
        body = {
            "category_code": "no_such_category",
            "title": "Move boxes to the van",
            "description": "Six boxes, ground floor.",
            "pay_amount_paise": 50000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=2)).isoformat(),
            "lat": -20.5,
            "lng": 65.5,
            "area_label": "BTM Layout",
            "address": ADDRESS,
            "draft_id": draft,
        }
        assert client.post("/v1/jobs", json=body, headers=owner["auth"]).status_code >= 400
        assert len(_drafts(client, owner)) == 1
        body["category_code"] = "delivery"
        assert client.post("/v1/jobs", json=body, headers=owner["auth"]).status_code == 201
        assert _drafts(client, owner) == []


@needs_db
def test_drafts_end_after_30_days_and_with_the_account() -> None:
    with _client() as client:
        owner = _user(client, "Client Hema")
        uid = uuid.UUID(owner["user_id"])
        old, fresh = str(uuid.uuid4()), str(uuid.uuid4())
        _save(client, owner, old, title="Old one")
        _save(client, owner, fresh, title="Fresh one", address=ADDRESS)
        _sql(
            "update jobs.job_drafts set updated_at = now() - interval '31 days' where id = $1",
            uuid.UUID(old),
        )
        assert [d["draft_id"] for d in _drafts(client, owner)] == [fresh]  # before any clean-up
        rule = next(r for r in RULES if r.table == "jobs.job_drafts")
        _sql(delete_sql(rule).replace(":n", "1000"))
        left = _sql("select id from jobs.job_drafts where client_id = $1", uid)
        assert [str(r["id"]) for r in left] == [fresh]

        jobs = client.app.state.jobs
        assert [d["address"] for d in jobs.export_for(uid)["gig_drafts"]] == [ADDRESS]
        jobs.erase_user(uid)
        assert _drafts(client, owner) == []


@needs_db
def test_edit_tells_waiting_applicants_only_about_pay_or_time() -> None:
    with _client() as client:
        owner, waiting = _user(client, "Client Hema"), _user(client, "Worker Arun")
        gone = _user(client, "Worker Bala")
        job_id = _job(client, owner)
        client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=waiting["auth"])
        app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=gone["auth"]).json()
        client.post(f"/v1/applications/{app['application_id']}/withdraw", headers=gone["auth"])
        assert client.get(f"/v1/jobs/{job_id}", headers=owner["auth"]).json()["can_edit"] is True
        assert client.get(f"/v1/jobs/{job_id}", headers=waiting["auth"]).json()["can_edit"] is False

        r = _edit(client, owner, job_id, title="Move ten boxes", slots=3)
        assert r.status_code == 200, r.text
        _relay(client)
        assert _changes(client, waiting) == []

        start = datetime.now(UTC) + timedelta(days=2)
        change = {
            "pay_amount_paise": 70000,
            "starts_at": start.isoformat(),
            "ends_at": (start + timedelta(hours=3)).isoformat(),
        }
        for _ in range(2):  # the same request again changes nothing and tells nobody
            assert _edit(client, owner, job_id, **change).status_code == 200
        _relay(client)
        [item] = _changes(client, waiting)
        assert item["title"] == "Changed: Move ten boxes"
        assert item["body"].startswith("The pay and the time have changed.")
        assert item["data"]["job_id"] == job_id
        assert _changes(client, gone) == []

        seen = client.get(f"/v1/jobs/{job_id}", headers=waiting["auth"]).json()
        assert (seen["title"], seen["slots"]) == ("Move ten boxes", 3)
        assert seen["description"] == "Six boxes, ground floor."  # not sent, so not touched
        rows = _sql(
            "select data from ops.audit_log where action = 'job.edit' and entity_id = $1 "
            "order by created_at",
            uuid.UUID(job_id),
        )
        logged = [json.loads(r["data"]) for r in rows]
        assert len(logged) == 2
        assert logged[0]["texts_changed"] == ["title"]
        assert "boxes" not in json.dumps(logged)  # texts never go into a log nobody can erase
        assert logged[1]["before"]["pay_paise"] == 50000
        assert logged[1]["after"]["pay_paise"] == 70000


@needs_db
def test_no_edit_once_someone_is_accepted_or_by_someone_else() -> None:
    with _client() as client:
        owner, worker = _user(client, "Client Hema"), _user(client, "Worker Arun")
        job_id = _job(client, owner)
        r = _edit(client, worker, job_id, title="Hijacked gig")
        assert r.status_code == 403
        assert _edit(client, owner, job_id, slots=21).status_code == 422
        assert _edit(client, owner, job_id, starts_at="2030-01-01T10:00:00").status_code == 422
        app = client.post(f"/v1/jobs/{job_id}/applications", json={}, headers=worker["auth"]).json()
        client.post(f"/v1/applications/{app['application_id']}/accept", headers=owner["auth"])
        r = _edit(client, owner, job_id, pay_amount_paise=5000)
        assert (r.status_code, r.json()["code"]) == (409, "GIG_LOCKED")
        assert client.get(f"/v1/jobs/{job_id}", headers=owner["auth"]).json()["can_edit"] is False
