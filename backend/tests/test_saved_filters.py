"""Redesign 6.5: saved gigs, their reminder, and the feed's start and pay filters.

* Saving twice is one row; only open gigs of other people; a closed gig leaves after a day.
* One reminder within 2 hours of the start, again only if the start moves, and never for someone
  who already answered.
* "Today" is a day in India, and an hourly gig counts with all its hours.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.jobs.domain.models import StartsWhen, start_window
from gigssy.modules.jobs.infra import saved
from gigssy.modules.jobs.infra.saved import RemindSaved
from tests.test_job_map import _corner, _feed, _map, _post
from tests.test_ratings_noshows import _client, _job, _relay, _sql, _user, pytestmark  # noqa: F401


# ---------------------------------------------------------------- the rule, no database
def test_days_are_days_in_india() -> None:
    late = datetime(2026, 12, 23, 20, 0, tzinfo=UTC)  # 01:30 on the 24th in India
    midnight = datetime(2026, 12, 23, 18, 30, tzinfo=UTC)
    day = timedelta(days=1)
    assert start_window(None, late) == (None, None)
    assert start_window(StartsWhen.SOON, late) == (None, late + timedelta(hours=2))
    assert start_window(StartsWhen.TODAY, late) == (None, midnight + day)
    assert start_window(StartsWhen.TOMORROW, late) == (midnight + day, midnight + 2 * day)
    assert start_window(StartsWhen.WEEK, late) == (None, midnight + 7 * day)


# ---------------------------------------------------------------- saved gigs
def _saved(client: Any, who: dict[str, Any]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = client.get("/v1/me/saved-jobs", headers=who["auth"]).json()
    return items


def _save(client: Any, who: dict[str, Any], job: str) -> Any:
    return client.put(f"/v1/me/saved-jobs/{job}", headers=who["auth"])


def test_save_list_and_remove() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        job = _job(client, owner)
        detail = f"/v1/jobs/{job}"
        assert client.get(detail, headers=worker["auth"]).json()["saved"] is False
        assert _save(client, worker, job).status_code == 204
        assert _save(client, worker, job).status_code == 204  # again: nothing changes
        assert client.get(detail, headers=worker["auth"]).json()["saved"] is True
        [mine] = _saved(client, worker)
        assert (mine["job_id"], mine["status"], mine["pay_paise"]) == (job, "open", 50000)
        assert "address" not in mine and "lat" not in mine
        assert _saved(client, owner) == []

        assert _save(client, owner, job).status_code == 409  # their own gig
        assert _save(client, worker, str(uuid.uuid4())).status_code == 404
        assert client.put(f"/v1/me/saved-jobs/{job}").status_code == 401

        for _ in range(2):
            gone = client.delete(f"/v1/me/saved-jobs/{job}", headers=worker["auth"])
            assert gone.status_code == 204
        assert _saved(client, worker) == []


def test_a_closed_gig_stays_a_day_and_cannot_be_saved_anew() -> None:
    with _client() as client:
        owner, worker, late = (_user(client, n) for n in ("Kavya Client", "Arun", "Late Lata"))
        off, open_ = _job(client, owner), _job(client, owner)
        _save(client, worker, off)
        _save(client, worker, open_)
        client.post(f"/v1/jobs/{off}/cancel", json={}, headers=owner["auth"])
        assert [(i["job_id"], i["status"]) for i in _saved(client, worker)] == [
            (open_, "open"),
            (off, "cancelled"),
        ]
        refused = _save(client, late, off)
        assert (refused.status_code, refused.json()["code"]) == (409, "JOB_NOT_OPEN")
        assert _save(client, worker, off).status_code == 204  # already saved: no complaint
        _age(off)
        assert [i["job_id"] for i in _saved(client, worker)] == [open_]


def _age(job: str) -> None:
    """Closed two days ago. The table's trigger would set updated_at back to now."""
    _sql(
        "with off as (select set_config('session_replication_role', 'replica', true)) "
        "update jobs.jobs set updated_at = now() - interval '2 days' from off where id = $1",
        uuid.UUID(job),
    )


def test_gigs_of_blocked_people_and_the_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(saved, "MAX_SAVED", 1)
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        first, second = _job(client, owner), _job(client, owner)
        assert _save(client, worker, first).status_code == 204
        full = _save(client, worker, second)
        assert (full.status_code, full.json()["code"]) == (409, "SAVED_FULL")
        client.post(
            "/v1/blocks", json={"blocked_user_id": owner["user_id"]}, headers=worker["auth"]
        )
        assert _saved(client, worker) == []


def test_saved_gigs_are_exported_and_erased_with_the_account() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        job = _job(client, owner)
        _save(client, worker, job)
        jobs = client.app.state.container.jobs
        me = uuid.UUID(worker["user_id"])
        assert [str(g["job_id"]) for g in jobs.export_for(me)["saved_gigs"]] == [job]
        jobs.erase_user(me)
        assert _saved(client, worker) == []


# ---------------------------------------------------------------- the reminder
def test_one_reminder_and_another_only_if_the_start_moves() -> None:
    with _client() as client:
        owner = _user(client, "Kavya Client")
        worker, applied, blocker = (_user(client, n) for n in ("Arun", "Bina", "Chitra"))
        job = _job(client, owner, starts_in=timedelta(hours=5))
        for who in (worker, applied, blocker):
            _save(client, who, job)
        client.post(f"/v1/jobs/{job}/applications", json={}, headers=applied["auth"])
        client.post(
            "/v1/blocks", json={"blocked_user_id": owner["user_id"]}, headers=blocker["auth"]
        )
        jobs = client.app.state.container.jobs
        remind = RemindSaved(jobs.session_factory, jobs.hidden)
        now = datetime.now(UTC)

        def told(who: dict[str, Any]) -> list[dict[str, Any]]:
            _relay(client)
            items = client.get("/v1/inbox", headers=who["auth"]).json()["items"]
            return [i for i in items if i["type"] == "saved_gig_soon"]

        remind(now + timedelta(hours=2, minutes=50))
        assert told(worker) == []  # more than 2 hours to go
        remind(now + timedelta(hours=3, minutes=10))
        remind(now + timedelta(hours=3, minutes=15))  # the next round says nothing new
        [note] = told(worker)
        assert note["title"] == "Starting soon: Move boxes to the van"
        assert "has 1 place free" in note["body"]
        assert note["data"]["job_id"] == job
        assert told(applied) == [] and told(blocker) == []

        _sql(
            "update jobs.jobs set starts_at = starts_at + interval '30 minutes' where id = $1",
            uuid.UUID(job),
        )
        remind(now + timedelta(hours=4))
        assert len(told(worker)) == 2


def test_no_reminder_for_a_gig_saved_just_before_it_starts() -> None:
    with _client() as client:
        owner, worker = _user(client, "Kavya Client"), _user(client, "Arun")
        job = _job(client, owner, starts_in=timedelta(hours=1))
        _save(client, worker, job)
        client.app.state.container.jobs.remind_saved()
        rows = _sql("select reminded_for from jobs.saved_jobs where job_id = $1", uuid.UUID(job))
        assert rows[0]["reminded_for"] is None


# ---------------------------------------------------------------- feed filters
def test_start_and_pay_filters_agree_on_list_and_map() -> None:
    with _client() as client:
        lat, lng = _corner()
        owner, viewer = _user(client, "Kavya Client"), _user(client, "Arun")
        now = datetime.now(UTC)
        midnight = start_window(StartsWhen.TOMORROW, now)[0]
        assert midnight is not None

        def gig(start: datetime, hours: int, pay: int, unit: str, **more: Any) -> str:
            return _post(
                client,
                owner,
                lat,
                lng,
                starts_at=start.isoformat(),
                ends_at=(start + timedelta(hours=hours)).isoformat(),
                pay_amount_paise=pay,
                pay_unit=unit,
                **more,
            )

        soon = gig(now + timedelta(minutes=1), 1, 30_000, "fixed", category_code="delivery")
        tomorrow = gig(midnight + timedelta(hours=9), 5, 15_000, "hour")  # 750 in all
        week = gig(midnight + timedelta(days=3), 2, 15_000, "hour")  # 300 in all
        later = gig(midnight + timedelta(days=10), 2, 90_000, "day")
        ours = {soon, tomorrow, week, later}

        def both(**kw: Any) -> set[str]:
            listed = {i["job_id"] for i in _feed(client, viewer, lat, lng, limit=50, **kw)["items"]}
            mapped = {j["job_id"] for j in _map(client, viewer, lat, lng, 14, **kw)["jobs"]}
            assert listed & ours == mapped & ours
            return listed & ours

        assert both() == ours
        assert both(starts="soon") == {soon}
        assert both(starts="tomorrow") - {soon} == {tomorrow}
        assert both(starts="week") == {soon, tomorrow, week}
        assert soon in both(starts="today") or now + timedelta(minutes=1) >= midnight
        assert both(min_pay_paise=40_000) == {tomorrow, later}
        assert both(min_pay_paise=75_000) == {tomorrow, later}  # exactly enough is enough
        assert both(min_pay_paise=40_000, starts="week") == {tomorrow}
        assert both(category="delivery,event_staff") == ours
        assert both(category="delivery") == {soon}

        bad = client.get("/v1/jobs", params={"starts": "someday"}, headers=viewer["auth"])
        assert bad.status_code == 422
