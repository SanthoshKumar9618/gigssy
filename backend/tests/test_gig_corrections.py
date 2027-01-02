"""A6: staff put a gig back that was marked as done by mistake, hide one while they check it, and
count a client who did not come."""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Any

import pytest

from tests.gig_time import begin, starts_in
from tests.test_disputes import _open, _staff
from tests.test_gig_ending import _hired, _post, _status
from tests.test_ratings_noshows import (
    _client,
    _db_ready,
    _hire_and_unlock,
    _job,
    _rate,
    _relay,
    _sql,
    _user,
)

WHY = {"reason": "Pressed by mistake, both agree"}


def _ready() -> bool:
    return _db_ready() and bool(
        _sql(
            "select count(*) as n from information_schema.columns where table_schema = 'jobs' "
            "and table_name = 'jobs' and column_name = 'reopened_at'"
        )[0]["n"]
    )


pytestmark = pytest.mark.skipif(not _ready(), reason="needs migration 0043")


def _fix(client: Any, staff: dict[str, Any], job: str, what: str, body: Any = None) -> Any:
    return client.post(f"/admin/v1/jobs/{job}/{what}", json=body or WHY, headers=staff["auth"])


def _types(client: Any, who: dict[str, Any]) -> list[str]:
    return [i["type"] for i in client.get("/v1/inbox", headers=who["auth"]).json()["items"]]


def _jobs_done(who: dict[str, Any]) -> int:
    row = _sql("select jobs_done from identity.users where id = $1", uuid.UUID(who["user_id"]))
    return int(row[0]["jobs_done"])


def _done(client: Any, unlock: bool = True) -> tuple[dict[str, Any], dict[str, Any], str, str]:
    owner, worker = _user(client, "Client Hema"), _user(client, "Arun")
    job = _job(client, owner)
    app = (_hire_and_unlock if unlock else _hired)(client, owner, worker, job)
    begin(job)
    assert _post(client, owner, job, "complete").is_success
    _relay(client)
    return owner, worker, job, app


# ---------------------------------------------------------------- put back
def test_a_gig_marked_done_by_mistake_goes_back_and_can_be_finished_again() -> None:
    with _client() as client:
        owner, worker, job, _ = _done(client)
        admin = _staff(client)
        assert _jobs_done(worker) == 1

        r = _fix(client, admin, job, "reopen")
        assert r.status_code == 200, r.text
        d = r.json()
        assert (d["status"], d["completed_at"]) == ("in_progress", None)
        assert d["history"][-1]["from_status"] == "completed"
        assert d["staff_actions"][-1]["action"] == "job.reopen"
        _relay(client)

        assert _status(client, worker, job) == ("in_progress", "unlocked")
        assert _jobs_done(worker) == 0
        assert client.get("/v1/me/earnings", headers=worker["auth"]).json()["items"] == []
        for person in (owner, worker):
            assert "gig_reopened" in _types(client, person)
        assert _rate(client, owner, job, worker, 5).status_code == 403  # not done any more

        assert _post(client, owner, job, "complete").is_success
        _relay(client)
        assert _status(client, worker, job) == ("completed", "completed")
        assert _jobs_done(worker) == 1


def test_someone_who_never_opened_the_contact_is_accepted_again_not_unlocked() -> None:
    with _client() as client:
        _, worker, job, _ = _done(client, unlock=False)
        assert _fix(client, _staff(client), job, "reopen").is_success
        assert _status(client, worker, job) == ("in_progress", "accepted")


def test_what_cannot_be_put_back() -> None:
    with _client() as client:
        admin = _staff(client)
        owner, worker, rated, _ = _done(client)
        assert _rate(client, owner, rated, worker, 5).status_code == 201
        assert _fix(client, admin, rated, "reopen").status_code == 409

        _, worker, paid, app = _done(client)
        _sql("update jobs.applications set pay_received_at = now() where id = $1", uuid.UUID(app))
        r = _fix(client, admin, paid, "reopen")
        assert r.status_code == 409 and "pay" in r.text

        _, _, old, _ = _done(client)
        _sql(
            "update jobs.jobs set completed_at = now() - interval '49 hours' where id = $1",
            uuid.UUID(old),
        )
        assert _fix(client, admin, old, "reopen").status_code == 409

        running = _job(client, owner)
        assert _fix(client, admin, running, "reopen").status_code == 409
        assert _fix(client, admin, str(uuid.uuid4()), "reopen").status_code == 404
        assert _fix(client, admin, running, "reopen", {"reason": "x"}).status_code == 422


def test_the_sweep_gives_a_gig_that_was_put_back_a_day() -> None:
    with _client() as client:
        _, worker, job, _ = _done(client)
        assert _fix(client, _staff(client), job, "reopen").is_success
        starts_in(job, timedelta(hours=-40))  # over long ago
        sweep = client.app.state.container.jobs.complete_forgotten()
        sweep()
        assert _status(client, worker, job)[0] == "in_progress"
        _sql(
            "update jobs.jobs set reopened_at = now() - interval '25 hours' where id = $1",
            uuid.UUID(job),
        )
        sweep()
        assert _status(client, worker, job)[0] == "completed"


def test_a_gig_put_back_closes_when_nobody_is_left_on_it() -> None:
    with _client() as client:
        owner, worker, job, app = _done(client)
        assert _fix(client, _staff(client), job, "reopen").is_success
        r = _post(client, owner, job, "no-show", {"application_id": app})
        assert r.status_code == 200, r.text
        assert _status(client, worker, job) == ("expired", "no_show")


# ---------------------------------------------------------------- hide
def test_a_hidden_gig_is_found_by_nobody_new() -> None:
    with _client() as client:
        owner, applied, new = (_user(client, n) for n in ("Client Hema", "Arun", "Bala"))
        job, admin = _job(client, owner), _staff(client)
        r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=applied["auth"])
        assert r.status_code == 201
        assert client.put(f"/v1/me/saved-jobs/{job}", headers=new["auth"]).status_code == 204

        def saved() -> list[str]:
            rows = client.get("/v1/me/saved-jobs", headers=new["auth"]).json()
            return [r["job_id"] for r in rows]

        def feed(who: dict[str, Any]) -> list[str]:
            # Every page: earlier runs on the same day leave their gigs at this spot.
            where: dict[str, Any] = {"lat": -20.5, "lng": 65.5, "radius_km": 2, "limit": 50}
            found: list[str] = []
            while True:
                page = client.get("/v1/jobs", params=where, headers=who["auth"])
                assert page.status_code == 200, page.text
                found += [j["job_id"] for j in page.json()["items"]]
                if not page.json()["next_cursor"]:
                    return found
                where["cursor"] = page.json()["next_cursor"]

        def page(who: dict[str, Any]) -> int:
            return int(client.get(f"/v1/jobs/{job}", headers=who["auth"]).status_code)

        assert job in feed(new) and page(new) == 200 and saved() == [job]
        r = _fix(client, admin, job, "hide")
        assert r.status_code == 200 and r.json()["hidden_at"]
        assert _fix(client, admin, job, "hide").status_code == 409
        _relay(client)

        assert job not in feed(new) and saved() == []
        assert page(new) == 404
        no = client.post(f"/v1/jobs/{job}/applications", json={}, headers=new["auth"])
        assert no.status_code == 404
        assert page(applied) == page(owner) == 200
        assert client.get(f"/v1/jobs/{job}", headers=owner["auth"]).json()["hidden"] is True
        inbox = client.get("/v1/inbox", headers=owner["auth"]).json()["items"]
        note = next(i for i in inbox if i["type"] == "gig_hidden")
        assert WHY["reason"] not in str(note)  # the reason is for staff

        assert _fix(client, admin, job, "show").json()["hidden_at"] is None
        _relay(client)
        assert job in feed(new) and page(new) == 200 and saved() == [job]
        assert "gig_shown" in _types(client, owner)
        assert _fix(client, admin, job, "show").status_code == 409


def test_a_hidden_gig_cannot_be_boosted_and_a_late_boost_alerts_nobody() -> None:
    with _client() as client:
        owner = _user(client, "Client Hema")
        job = _job(client, owner)
        assert _fix(client, _staff(client), job, "hide").is_success
        facts = client.app.state.jobs.job_facts(uuid.UUID(job))
        assert facts.hidden is True
        from gigssy.modules.jobs.infra.postgres import apply_boost

        jobs = client.app.state.jobs
        until = facts.ends_at
        assert apply_boost(jobs.session_factory, uuid.uuid4(), uuid.UUID(job), "wide", until)
        n = _sql(
            "select count(*) as n from ops.outbox where event_type = 'JobPromoted' "
            "and aggregate_id = $1",
            uuid.UUID(job),
        )
        assert n[0]["n"] == 0


def test_only_an_admin_who_is_not_part_of_the_gig() -> None:
    with _client() as client:
        owner = _user(client, "Client Hema")
        job = _job(client, owner)
        reviewer = _staff(client, "reviewer")
        for what in ("reopen", "hide", "show"):
            assert _fix(client, reviewer, job, what).status_code == 403
            assert _fix(client, owner, job, what).status_code == 403
            assert client.post(f"/admin/v1/jobs/{job}/{what}", json=WHY).status_code == 401
        admin = _staff(client)
        _sql(
            "update jobs.jobs set client_id = $1 where id = $2",
            uuid.UUID(admin["user_id"]),
            uuid.UUID(job),
        )
        assert _fix(client, admin, job, "hide").status_code == 403


# ---------------------------------------------------------------- the client did not come
def _agree(client: Any, admin: dict[str, Any], case: str, **more: Any) -> Any:
    body = {"outcome": "upheld", "message": "You are right, the client was not there."} | more
    return client.post(f"/admin/v1/disputes/{case}/resolve", json=body, headers=admin["auth"])


def _strikes(client: Any, admin: dict[str, Any], who: dict[str, Any]) -> list[dict[str, Any]]:
    r = client.get("/admin/v1/no-shows", params={"user_id": who["user_id"]}, headers=admin["auth"])
    rows: list[dict[str, Any]] = r.json()
    return rows


def test_a_client_who_did_not_come_is_counted_once_per_gig() -> None:
    with _client() as client:
        owner, admin = _user(client, "Client Hema"), _staff(client)
        workers = [_user(client, n) for n in ("Arun", "Bala", "Chitra")]
        for n, worker in enumerate(workers, start=1):
            job = _job(client, owner)
            _hire_and_unlock(client, owner, worker, job)
            case = _open(client, worker, job).json()["dispute_id"]
            assert _agree(client, admin, case, client_no_show=True).is_success
            _relay(client)
            rows = _strikes(client, admin, owner)
            assert (len(rows), rows[0]["kind"], rows[0]["strikes_30d"]) == (n, "client_no_show", n)
        assert _types(client, owner).count("client_no_show") == 3

        # Asked for a look at the third, and nothing is blocked by itself.
        reports = _sql(
            "select details from safety.reports where reported_user_id = $1",
            uuid.UUID(owner["user_id"]),
        )
        assert len(reports) == 1 and "number 3" in reports[0]["details"]
        bans = _sql("select 1 from safety.apply_bans where user_id = $1", owner["user_id"])
        assert bans == []
        # As a worker they missed nothing.
        assert client.get("/v1/me/stats/work", headers=owner["auth"]).json()["no_shows"] == 0

        voided = client.post(
            f"/admin/v1/no-shows/{_strikes(client, admin, owner)[0]['strike_id']}/void",
            json={"note": "They were there after all"},
            headers=admin["auth"],
        )
        assert voided.status_code == 200, voided.text
        assert len(_strikes(client, admin, owner)) == 2


def test_two_workers_on_one_gig_count_it_once_and_wrong_uses_are_refused() -> None:
    with _client() as client:
        owner, admin = _user(client, "Client Hema"), _staff(client)
        a, b = _user(client, "Arun"), _user(client, "Bala")
        job = _job(client, owner)
        _sql("update jobs.jobs set slots = 2 where id = $1", uuid.UUID(job))
        for w in (a, b):
            _hire_and_unlock(client, owner, w, job)
        cases = [_open(client, w, job).json()["dispute_id"] for w in (a, b)]
        rejected = _agree(client, admin, cases[0], outcome="rejected", client_no_show=True)
        assert rejected.status_code == 422 or rejected.status_code == 400, rejected.text
        for case in cases:
            assert _agree(client, admin, case, client_no_show=True).is_success
        assert len(_strikes(client, admin, owner)) == 1

        by_client = _open(client, owner, job, about_user_id=a["user_id"]).json()["dispute_id"]
        assert not _agree(client, admin, by_client, client_no_show=True).is_success
