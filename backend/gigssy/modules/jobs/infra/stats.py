""" "Your performance" (redesign 6.9): a worker's and a client's own numbers, read only.

Everything is counted from the gigs themselves on each request; only the monthly goal is stored.
Weeks start on Monday and months on the 1st, in India. Only the person sees their numbers.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.modules.jobs.infra.earnings import _MINE
from gigssy.modules.jobs.infra.postgres import WHOLE_PAY
from gigssy.shared.months import IST, month

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

WORK_WEEKS = 8
HIRING_WEEKS = 6

# user -> (gig, stars) of every rating they received
RatingsReceived = Callable[[uuid.UUID], list[tuple[uuid.UUID, int]]]

_WEEK = "date_trunc('week', {} AT TIME ZONE 'Asia/Kolkata')::date"


@dataclass(frozen=True)
class Rated:
    avg: float | None
    count: int
    five_stars: int


@dataclass(frozen=True)
class WorkWeek:
    starts_on: date
    earned_paise: int


@dataclass(frozen=True)
class WorkStats:
    month: str
    earned_paise: int
    earned_before_paise: int
    goal_paise: int | None
    last_gig_title: str | None
    last_gig_paise: int | None
    weeks: list[WorkWeek]
    streak_weeks: int
    gigs_done: int
    gigs_this_month: int
    rating_avg: float | None
    rating_count: int
    five_star_count: int
    decided: int
    hired: int
    no_shows: int
    repeat_clients: int


@dataclass(frozen=True)
class HiringWeek:
    starts_on: date
    posted: int
    filled: int


@dataclass(frozen=True)
class HiringStats:
    weeks: list[HiringWeek]
    posted: int
    filled: int
    still_open: int
    first_applicant_minutes: int | None
    fill_minutes: int | None
    rehired: int
    rating_avg: float | None
    rating_count: int


def monday(now: datetime) -> date:
    today = now.astimezone(IST).date()
    return today - timedelta(days=today.weekday())


def last_weeks(now: datetime, n: int) -> list[date]:
    """The n newest weeks, this one last."""
    this = monday(now)
    return [this - timedelta(weeks=back) for back in range(n - 1, -1, -1)]


def streak(worked: set[date], this_week: date) -> int:
    """Weeks in a row with a finished gig. This week can still get one, so it never breaks it."""
    week = this_week if this_week in worked else this_week - timedelta(weeks=1)
    n = 0
    while week in worked:
        n += 1
        week -= timedelta(weeks=1)
    return n


def same_days_before(now: datetime) -> tuple[datetime, datetime]:
    """Last month up to the same day and time; its end when it was shorter."""
    this = month(None, now)
    before = month((this.start - timedelta(days=1)).strftime("%Y-%m"), now)
    return before.start, min(before.start + (now - this.start), before.end)


class SqlStats:
    def __init__(
        self,
        session_factory: sessionmaker[Session],
        ratings: RatingsReceived | None,
        no_shows: Callable[[uuid.UUID], int] | None,
    ) -> None:
        self._sf = session_factory
        self._ratings = ratings
        self._no_shows = no_shows

    def _rated(self, s: Session, user_id: uuid.UUID, as_client: bool) -> Rated:
        """Only for this side: a gig I posted was rated by its workers, the others by a client."""
        got = self._ratings(user_id) if self._ratings else []
        r = s.execute(
            text(
                """
                SELECT round(avg(r.stars), 2) AS avg, count(*) AS n,
                       count(*) FILTER (WHERE r.stars = 5) AS five
                FROM unnest(CAST(:gigs AS uuid[]), CAST(:stars AS int[])) r(gig, stars)
                JOIN jobs.jobs j ON j.id = r.gig
                WHERE (j.client_id = :u) = :as_client
                """
            ),
            {
                "gigs": [str(g) for g, _ in got],
                "stars": [n for _, n in got],
                "u": user_id,
                "as_client": as_client,
            },
        ).one()
        return Rated(None if r.avg is None else float(r.avg), int(r.n), int(r.five))

    def work(self, user_id: uuid.UUID, now: datetime) -> WorkStats:
        this = month(None, now)
        before_start, before_end = same_days_before(now)
        with self._sf() as s:
            total = s.execute(
                text(
                    f"""
                    SELECT count(*) AS gigs,
                      count(*) FILTER (WHERE j.completed_at >= :start) AS gigs_month,
                      coalesce(sum(round({WHOLE_PAY}))
                        FILTER (WHERE j.completed_at >= :start), 0) AS earned,
                      coalesce(sum(round({WHOLE_PAY})) FILTER (
                        WHERE j.completed_at >= :b_start AND j.completed_at < :b_end), 0) AS before
                    {_MINE}
                    """
                ),
                {
                    "u": user_id,
                    "start": this.start,
                    "b_start": before_start,
                    "b_end": before_end,
                },
            ).one()
            by_week = {
                r.week: int(r.earned)
                for r in s.execute(
                    text(
                        f"SELECT {_WEEK.format('j.completed_at')} AS week, "
                        f"sum(round({WHOLE_PAY})) AS earned {_MINE} GROUP BY 1"
                    ),
                    {"u": user_id},
                )
            }
            last = s.execute(
                text(
                    f"SELECT j.title, round({WHOLE_PAY}) AS pay {_MINE} "
                    "ORDER BY j.completed_at DESC, j.id LIMIT 1"
                ),
                {"u": user_id},
            ).first()
            repeat = s.execute(
                text(
                    f"SELECT count(*) FROM (SELECT j.client_id {_MINE} "
                    "GROUP BY j.client_id HAVING count(*) >= 2) c"
                ),
                {"u": user_id},
            ).scalar_one()
            # ``decided_at`` is set by accept and decline only.
            asked = s.execute(
                text(
                    "SELECT count(*) AS decided, count(*) FILTER (WHERE status <> 'declined') "
                    "AS hired FROM jobs.applications "
                    "WHERE freelancer_id = :u AND decided_at IS NOT NULL"
                ),
                {"u": user_id},
            ).one()
            goal = s.execute(
                text("SELECT monthly_paise FROM jobs.goals WHERE user_id = :u"), {"u": user_id}
            ).scalar()
            rated = self._rated(s, user_id, as_client=False)
        return WorkStats(
            month=this.label,
            earned_paise=int(total.earned),
            earned_before_paise=int(total.before),
            goal_paise=goal,
            last_gig_title=last.title if last else None,
            last_gig_paise=int(last.pay) if last else None,
            weeks=[WorkWeek(w, by_week.get(w, 0)) for w in last_weeks(now, WORK_WEEKS)],
            streak_weeks=streak(set(by_week), monday(now)),
            gigs_done=int(total.gigs),
            gigs_this_month=int(total.gigs_month),
            rating_avg=rated.avg,
            rating_count=rated.count,
            five_star_count=rated.five_stars,
            decided=int(asked.decided),
            hired=int(asked.hired),
            no_shows=self._no_shows(user_id) if self._no_shows else 0,
            repeat_clients=int(repeat),
        )

    def hiring(self, user_id: uuid.UUID, now: datetime) -> HiringStats:
        """Gigs posted in the last weeks. "Filled" = every place was taken at some moment, from the
        status history: a later cancel or no-show doesn't undo it."""
        weeks = last_weeks(now, HIRING_WEEKS)
        since = datetime(weeks[0].year, weeks[0].month, weeks[0].day, tzinfo=IST)
        with self._sf() as s:
            rows = s.execute(
                text(
                    f"""
                    WITH g AS (
                      SELECT j.id, j.status, j.created_at,
                        {_WEEK.format("j.created_at")} AS week,
                        (SELECT min(h.changed_at) FROM jobs.status_history h
                          WHERE h.job_id = j.id AND h.to_status = 'filled') AS filled_at,
                        (SELECT min(a.created_at) FROM jobs.applications a
                          WHERE a.job_id = j.id) AS first_at
                      FROM jobs.jobs j WHERE j.client_id = :u AND j.created_at >= :since)
                    SELECT week, count(*) AS posted, count(filled_at) AS filled,
                      count(*) FILTER (WHERE status = 'open' AND filled_at IS NULL) AS open,
                      percentile_cont(0.5) WITHIN GROUP (
                        ORDER BY extract(epoch FROM first_at - created_at)) AS first_s,
                      percentile_cont(0.5) WITHIN GROUP (
                        ORDER BY extract(epoch FROM filled_at - created_at)) AS fill_s,
                      grouping(week) AS total
                    FROM g GROUP BY GROUPING SETS ((week), ())
                    """
                ),
                {"u": user_id, "since": since},
            ).all()
            rehired = s.execute(
                text(
                    "SELECT count(*) FROM (SELECT a.freelancer_id FROM jobs.applications a "
                    "JOIN jobs.jobs j ON j.id = a.job_id "
                    "WHERE j.client_id = :u AND a.status = 'completed' "
                    "GROUP BY a.freelancer_id HAVING count(*) >= 2) w"
                ),
                {"u": user_id},
            ).scalar_one()
            rated = self._rated(s, user_id, as_client=True)
        total = next(r for r in rows if r.total)  # the empty grouping set always has its row
        by_week = {r.week: r for r in rows if not r.total}
        return HiringStats(
            weeks=[
                HiringWeek(w, by_week[w].posted, by_week[w].filled)
                if w in by_week
                else HiringWeek(w, 0, 0)
                for w in weeks
            ],
            posted=total.posted,
            filled=total.filled,
            still_open=total.open,
            first_applicant_minutes=_minutes(total.first_s),
            fill_minutes=_minutes(total.fill_s),
            rehired=int(rehired),
            rating_avg=rated.avg,
            rating_count=rated.count,
        )

    def set_goal(self, user_id: uuid.UUID, monthly_paise: int) -> None:
        with self._sf.begin() as s:
            s.execute(
                text(
                    "INSERT INTO jobs.goals (user_id, monthly_paise) VALUES (:u, :p) "
                    "ON CONFLICT (user_id) DO UPDATE "
                    "SET monthly_paise = EXCLUDED.monthly_paise, updated_at = now()"
                ),
                {"u": user_id, "p": monthly_paise},
            )

    def remove_goal(self, user_id: uuid.UUID) -> None:
        with self._sf.begin() as s:
            s.execute(text("DELETE FROM jobs.goals WHERE user_id = :u"), {"u": user_id})

    def goal(self, user_id: uuid.UUID) -> int | None:
        with self._sf() as s:
            found: int | None = s.execute(
                text("SELECT monthly_paise FROM jobs.goals WHERE user_id = :u"), {"u": user_id}
            ).scalar()
            return found


def _minutes(seconds: object) -> int | None:
    return None if seconds is None else round(float(str(seconds)) / 60)
