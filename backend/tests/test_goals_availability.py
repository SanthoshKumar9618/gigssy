"""Redesign 6.9: your performance, the monthly goal, and when you can work.

* The numbers are counted from the gigs, in Indian weeks and months, and only I see mine.
* New-gig alerts follow my usual week and my break; applying and every other message don't.
* "Available today" is only ever my own word, and ends by itself at midnight.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from gigssy.modules.jobs.infra.stats import last_weeks, monday, same_days_before, streak
from gigssy.modules.notifications.domain.availability import (
    SLOTS,
    Availability,
    from_mask,
    slot_of,
    to_mask,
)
from gigssy.shared.kernel import DomainError
from gigssy.shared.months import IST
from tests.test_boosts import _alerts_at, _spot
from tests.test_gig_invites import _done, _invite, _items
from tests.test_ratings_noshows import (  # noqa: F401
    _client,
    _job,
    _rate,
    _relay,
    _sql,
    _user,
    pytestmark,
)

ME = uuid.uuid4()
THU = datetime(2026, 12, 24, 11, 0, tzinfo=IST)  # a Thursday


# ---------------------------------------------------------------- the rules, without a database
@pytest.mark.parametrize(
    ("hour", "slot"),
    [
        (5, None),
        (6, "thu_morning"),
        (11, "thu_morning"),
        (12, "thu_afternoon"),
        (17, "thu_evening"),
        (21, "thu_evening"),
        (22, None),
    ],
)
def test_the_parts_of_a_day(hour: int, slot: str | None) -> None:
    assert slot_of(THU.replace(hour=hour).astimezone(UTC)) == slot


def test_the_week_survives_the_database_mask() -> None:
    week = frozenset({"mon_morning", "thu_evening", "sun_evening"})
    assert from_mask(to_mask(week)) == week
    assert from_mask(to_mask(frozenset(SLOTS))) == set(SLOTS)
    assert to_mask(frozenset()) == 0


def test_alerts_follow_the_week_the_day_and_the_break() -> None:
    tonight, tomorrow = THU.replace(hour=18), THU + timedelta(days=1)
    assert Availability(ME).wants_alert(THU.replace(hour=23), THU)  # said nothing: any time

    mornings = Availability(ME, frozenset({"fri_morning"}))
    assert mornings.wants_alert(tomorrow, THU)
    assert not mornings.wants_alert(tonight, THU)

    today = Availability(ME, frozenset({"mon_morning"}), free_on=THU.date())
    assert today.free_today(THU) and today.wants_alert(tonight, THU)
    assert not today.wants_alert(tomorrow, THU)
    assert not today.free_today(THU + timedelta(days=1))  # ended by itself

    away = Availability(ME, free_on=THU.date(), paused_from=THU.date(), paused_to=THU.date())
    assert away.paused(THU) and not away.free_today(THU)
    assert not away.wants_alert(tomorrow, THU)
    assert away.wants_alert(tomorrow + timedelta(days=1), tomorrow)  # the day after


def test_midnight_is_midnight_in_india() -> None:
    a = Availability(ME, free_on=date(2026, 12, 25))
    assert not a.free_today(datetime(2026, 12, 24, 18, 29, tzinfo=UTC))
    assert a.free_today(datetime(2026, 12, 24, 18, 30, tzinfo=UTC))


@pytest.mark.parametrize(
    "bad",
    [
        {"week": frozenset({"mon_night"})},
        {"paused_from": THU.date()},
        {"paused_from": THU.date(), "paused_to": THU.date() - timedelta(days=1)},
        {"paused_from": THU.date(), "paused_to": THU.date() + timedelta(days=400)},
    ],
)
def test_a_wrong_availability_is_refused(bad: dict[str, Any]) -> None:
    with pytest.raises(DomainError):
        Availability(ME, **bad)


def test_weeks_and_streaks() -> None:
    this = date(2026, 12, 21)
    assert monday(THU) == this
    assert last_weeks(THU, 3) == [date(2026, 12, 7), date(2026, 12, 14), this]
    w = [this - timedelta(weeks=n) for n in range(5)]
    assert streak(set(), this) == 0
    assert streak({w[0]}, this) == 1
    assert streak({w[1], w[2]}, this) == 2  # this week can still get one
    assert streak({w[0], w[1], w[3]}, this) == 2
    assert streak({w[2], w[3]}, this) == 0


def test_last_month_is_compared_up_to_the_same_day() -> None:
    start, end = same_days_before(THU)
    assert (start, end) == (
        datetime(2026, 11, 1, tzinfo=IST),
        datetime(2026, 11, 24, 11, 0, tzinfo=IST),
    )
    # 31 March against a February of 28 days: all of it, and nothing of March.
    _, end = same_days_before(datetime(2027, 3, 31, 10, 0, tzinfo=IST))
    assert end == datetime(2027, 3, 1, tzinfo=IST)


# ---------------------------------------------------------------- through the API
def _get(client: Any, who: dict[str, Any], path: str) -> dict[str, Any]:
    r = client.get(path, headers=who["auth"])
    assert r.status_code == 200, r.text
    found: dict[str, Any] = r.json()
    return found


def _finished_at(job: str, at: datetime) -> None:
    _sql("update jobs.jobs set completed_at = $2 where id = $1", uuid.UUID(job), at)


def _can_work(client: Any, who: dict[str, Any], **body: Any) -> dict[str, Any]:
    r = client.put(
        "/v1/me/availability", json={"available_today": False, "week": [], **body},
        headers=who["auth"],
    )  # fmt: skip
    assert r.status_code == 200, r.text
    saved: dict[str, Any] = r.json()
    return saved


def test_a_new_person_has_zeros_not_errors() -> None:
    with _client() as client:
        me = _user(client, "Ravi")
        work = _get(client, me, "/v1/me/stats/work")
        assert (work["earned_paise"], work["gigs_done"], work["streak_weeks"]) == (0, 0, 0)
        assert (work["rating_avg"], work["goal_paise"], work["last_gig_title"]) == (None,) * 3
        assert len(work["weeks"]) == 8
        hiring = _get(client, me, "/v1/me/stats/hiring")
        assert (hiring["posted"], hiring["first_applicant_minutes"]) == (0, None)
        assert len(hiring["weeks"]) == 6
        assert client.get("/v1/me/stats/work").status_code == 401


def test_my_work_is_counted_from_my_gigs() -> None:
    with _client() as client:
        priya, asha, ravi = (_user(client, n) for n in ("Priya", "Asha", "Ravi"))
        pay = 50_000
        jobs = [_done(client, priya, ravi, 5), _done(client, priya, ravi, 4)]
        jobs.append(_done(client, asha, ravi, None))
        now = datetime.now(UTC)
        week = monday(now)
        # One this week, one last week, one long ago (outside the chart, still a gig done).
        _finished_at(jobs[0], now)
        _finished_at(jobs[1], now - timedelta(weeks=1))
        _finished_at(jobs[2], now - timedelta(weeks=30))

        # A no, a question still open, and a gig Ravi posted: rated by its worker.
        no, waiting = _job(client, priya), _job(client, priya)
        for j in (no, waiting):
            r = client.post(f"/v1/jobs/{j}/applications", json={}, headers=ravi["auth"])
            assert r.status_code == 201
        _sql(
            "update jobs.applications set status = 'declined', decided_at = now() "
            "where job_id = $1",
            uuid.UUID(no),
        )
        mine = _done(client, ravi, asha, None)
        assert _rate(client, asha, mine, ravi, 1).status_code == 201

        w = _get(client, ravi, "/v1/me/stats/work")
        assert (w["gigs_done"], w["repeat_clients"], w["streak_weeks"]) == (3, 1, 2)
        assert (w["decided"], w["hired"]) == (4, 3)
        assert (w["rating_avg"], w["rating_count"], w["five_star_count"]) == (4.5, 2, 1)
        assert w["no_shows"] == 0 and w["last_gig_paise"] == pay
        assert w["weeks"][-1] == {"starts_on": week.isoformat(), "earned_paise": pay}
        assert w["weeks"][-2]["earned_paise"] == pay
        assert sum(x["earned_paise"] for x in w["weeks"]) == 2 * pay
        assert w["earned_paise"] == pay * w["gigs_this_month"]

        h = _get(client, ravi, "/v1/me/stats/hiring")
        assert (h["posted"], h["filled"], h["rating_avg"], h["rating_count"]) == (1, 1, 1.0, 1)


def test_a_withdrawn_no_show_does_not_count() -> None:
    with _client() as client:
        priya, ravi = _user(client, "Priya"), _user(client, "Ravi")
        job = _done(client, priya, ravi, None)
        app = _sql("select id from jobs.applications where job_id = $1", uuid.UUID(job))[0][0]
        _sql(
            "insert into safety.strikes (id, kind, user_id, job_id, application_id) "
            "values ($1, 'no_show', $2, $3, $4)",
            uuid.uuid4(), uuid.UUID(ravi["user_id"]), uuid.UUID(job), app,
        )  # fmt: skip
        assert _get(client, ravi, "/v1/me/stats/work")["no_shows"] == 1
        _sql(
            "update safety.strikes set voided_at = now(), voided_by = user_id, "
            "void_note = 'was there' where user_id = $1",
            uuid.UUID(ravi["user_id"]),
        )
        assert _get(client, ravi, "/v1/me/stats/work")["no_shows"] == 0


def test_my_hiring_is_counted_from_my_posts() -> None:
    with _client() as client:
        priya, ravi = _user(client, "Priya"), _user(client, "Ravi")
        done = [_done(client, priya, ravi, None) for _ in range(2)]
        _job(client, priya)
        # Posted, first applicant after 10 and 30 minutes, filled after 60 and 120.
        for job, first, full in ((done[0], 10, 60), (done[1], 30, 120)):
            j = uuid.UUID(job)
            _sql("update jobs.jobs set created_at = now() - interval '4 hours' where id = $1", j)
            _sql(
                "update jobs.applications set created_at = j.created_at + $2 * interval '1 min' "
                "from jobs.jobs j where j.id = job_id and j.id = $1",
                j, first,
            )  # fmt: skip
            _sql(
                "update jobs.status_history h set changed_at = j.created_at "
                "+ $2 * interval '1 min' from jobs.jobs j "
                "where j.id = h.job_id and j.id = $1 and h.to_status = 'filled'",
                j, full,
            )  # fmt: skip
        old = _job(client, priya)
        _sql(
            "update jobs.jobs set created_at = now() - interval '60 days' where id = $1",
            uuid.UUID(old),
        )
        h = _get(client, priya, "/v1/me/stats/hiring")
        assert (h["posted"], h["filled"], h["still_open"]) == (3, 2, 1)
        assert (h["first_applicant_minutes"], h["fill_minutes"]) == (20, 90)
        assert h["rehired"] == 1
        assert sum(w["posted"] for w in h["weeks"]) == 3
        assert sum(w["filled"] for w in h["weeks"]) == 2


def test_the_goal_is_mine_to_set_change_and_remove() -> None:
    with _client() as client:
        me, other = _user(client, "Ravi"), _user(client, "Asha")
        for paise in (800_000, 900_000):
            r = client.put("/v1/me/goal", json={"monthly_paise": paise}, headers=me["auth"])
            assert r.status_code == 204
            assert _get(client, me, "/v1/me/stats/work")["goal_paise"] == paise
        assert _get(client, other, "/v1/me/stats/work")["goal_paise"] is None
        for bad in (0, -5, 9_999, 100_000_001):
            r = client.put("/v1/me/goal", json={"monthly_paise": bad}, headers=me["auth"])
            assert r.status_code == 422
        assert client.delete("/v1/me/goal", headers=me["auth"]).status_code == 204
        assert _get(client, me, "/v1/me/stats/work")["goal_paise"] is None


def test_availability_is_saved_and_checked() -> None:
    today = datetime.now(IST).date()
    with _client() as client:
        me = _user(client, "Ravi")
        nothing = {"available_today": False, "week": [], "paused_from": None, "paused_to": None}
        assert _get(client, me, "/v1/me/availability") == nothing
        until = (today + timedelta(days=3)).isoformat()
        saved = _can_work(
            client, me, week=["sun_evening", "mon_morning"],
            paused_from=today.isoformat(), paused_to=until,
        )  # fmt: skip
        assert saved["week"] == ["mon_morning", "sun_evening"] and saved["paused_to"] == until
        assert _get(client, me, "/v1/me/availability") == saved
        for bad in (
            {"week": ["mon_night"]},
            {"paused_from": until},
            {"paused_from": until, "paused_to": today.isoformat()},
        ):
            body = {"available_today": False, "week": [], **bad}
            r = client.put("/v1/me/availability", json=body, headers=me["auth"])
            assert r.status_code == 422, bad
        _sql(
            "update notify.availability set paused_from = $2, paused_to = $2 where user_id = $1",
            uuid.UUID(me["user_id"]), today - timedelta(days=1),
        )  # fmt: skip
        assert _get(client, me, "/v1/me/availability")["paused_from"] is None  # over


def test_the_green_dot_is_my_own_word_for_today() -> None:
    today = datetime.now(IST).date()
    with _client() as client:
        priya, ravi = _user(client, "Priya"), _user(client, "Ravi")
        _done(client, priya, ravi, 5)

        def dots() -> tuple[bool, bool]:
            page = _get(client, priya, f"/v1/users/{ravi['user_id']}/public")
            [fav] = client.get("/v1/me/favourite-workers", headers=priya["auth"]).json()
            return page["available_today"], fav["available_today"]

        assert dots() == (False, False)
        _can_work(client, ravi, available_today=True)
        assert dots() == (True, True)
        _can_work(
            client, ravi, available_today=True,
            paused_from=today.isoformat(), paused_to=today.isoformat(),
        )  # fmt: skip
        assert dots() == (False, False)
        _sql(
            "update notify.availability set paused_from = null, paused_to = null, free_on = $2 "
            "where user_id = $1",
            uuid.UUID(ravi["user_id"]), today - timedelta(days=1),
        )  # fmt: skip
        assert dots() == (False, False)


def test_alerts_come_only_for_the_times_i_chose() -> None:
    at = _spot()
    today = datetime.now(IST).date()
    # The gig of ``_invite`` starts at the same time tomorrow: at night that is no slot at all.
    tomorrow = datetime.now(UTC) + timedelta(days=1)
    slot = slot_of(tomorrow)
    with _client() as client:
        owner = _user(client, "Priya")
        silent, right, wrong, away = (_user(client, n) for n in ("Ana", "Ben", "Cat", "Dev"))
        for w in (silent, right, wrong, away):
            _alerts_at(client, w, at[0] + 0.005, at[1])
        others = [s for s in SLOTS if s != slot]
        _can_work(client, right, week=[slot] if slot else [])
        _can_work(client, wrong, week=others)
        _can_work(client, away, paused_from=today.isoformat(), paused_to=today.isoformat())
        job = _invite(client, owner, [], at)["job_id"]
        _relay(client)
        got = [bool(_items(client, w, "job_nearby")) for w in (silent, right, wrong, away)]
        assert got == [True, True, False, False]
        # They can still find it and apply.
        r = client.post(f"/v1/jobs/{job}/applications", json={}, headers=away["auth"])
        assert r.status_code == 201


def test_goal_and_availability_are_in_the_export_and_erased() -> None:
    with _client() as client:
        me = _user(client, "Ravi")
        client.put("/v1/me/goal", json={"monthly_paise": 800_000}, headers=me["auth"])
        _can_work(client, me, week=["mon_morning"])
        r = client.get("/v1/me/data-export", headers=me["auth"])
        assert r.status_code == 200, r.text
        assert r.json()["jobs"]["monthly_goal_paise"] == 800_000
        assert r.json()["notifications"]["availability"]["usual_week"] == ["mon_morning"]
        c, uid = client.app.state.container, uuid.UUID(me["user_id"])
        c.jobs.erase_user(uid)
        c.notifications.erase_user(uid)
        for table in ("jobs.goals", "notify.availability"):
            assert not _sql(f"select 1 from {table} where user_id = $1", uid)
