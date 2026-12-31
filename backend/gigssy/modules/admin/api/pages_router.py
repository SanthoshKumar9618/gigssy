"""Read-only reports behind the console pages of redesign step 6.10. The two decisions taken on
those pages belong to other modules: Reviews (hide a rating) and Safety (dismiss a signal)."""

from __future__ import annotations

import datetime as dt
import uuid
from dataclasses import dataclass
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session, sessionmaker

from gigssy.modules.admin.domain.system import Integration, Rules
from gigssy.modules.admin.infra.boosts import BoostRow, BoostSummary, read_boosts
from gigssy.modules.admin.infra.feedback import FeedbackRow, read_feedback
from gigssy.modules.admin.infra.growth import Growth, read_growth
from gigssy.modules.admin.infra.health import Health, read_health
from gigssy.modules.admin.infra.signals import Signal, SignalNumbers, read_signals
from gigssy.shared.auth import CurrentStaff, current_staff
from gigssy.shared.kernel import Forbidden

router = APIRouter(prefix="/admin/v1", tags=["admin"], dependencies=[Depends(current_staff)])

_API_STARTED = dt.datetime.now(dt.UTC)


def _sessions(request: Request) -> sessionmaker[Session]:
    sf: sessionmaker[Session] = request.app.state.container.identity.session_factory
    return sf


Sessions = Annotated["sessionmaker[Session]", Depends(_sessions)]


@dataclass(frozen=True)
class HealthOut:
    checked_at: dt.datetime
    api_started_at: dt.datetime  # of the API copy that answered
    release: str | None
    health: Health
    integrations: list[Integration]


@router.get("/health")
def system_health(request: Request, sessions: Sessions) -> HealthOut:
    """Measured now: database round trip, worker heartbeat, waiting events. Outside services are
    not called: only whether an account is set up, and when it was last used."""
    c = request.app.state.container
    return HealthOut(
        checked_at=dt.datetime.now(dt.UTC),
        api_started_at=_API_STARTED,
        release=c.release or None,
        health=read_health(sessions),
        integrations=c.integrations,
    )


@router.get("/rules")
def platform_rules(request: Request) -> Rules:
    """The numbers the platform follows, from the code that enforces them. Read-only: the app and
    the terms tell people the same numbers, so they change together, with a release."""
    rules: Rules = request.app.state.container.rules
    return rules


@dataclass(frozen=True)
class BoostsOut:
    summary: BoostSummary  # "month" = this month in India, by payment time
    items: list[BoostRow]


@router.get("/boosts")
def boosts(
    sessions: Sessions,
    state: Literal["running", "ended", "refunded"] = "running",
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> BoostsOut:
    """Paid boosts, newest first, with the workers alerted and the applications since."""
    summary, items = read_boosts(sessions, state, limit, offset)
    return BoostsOut(summary, items)


@router.get("/growth")
def growth(
    sessions: Sessions, staff: CurrentStaff, months: Annotated[int, Query(ge=3, le=12)] = 6
) -> Growth:
    """Admin only, like the weekly metrics. Counts only, no personal data."""
    if "admin" not in staff.roles:
        raise Forbidden("only admins can see growth")
    return read_growth(sessions, months)


@dataclass(frozen=True)
class SignalsOut:
    numbers: SignalNumbers
    items: list[Signal]


@router.get("/signals")
def fraud_signals(
    sessions: Sessions,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> SignalsOut:
    """Patterns to look at, most serious first. Nobody is blocked by a signal."""
    numbers, items = read_signals(sessions, limit, offset)
    return SignalsOut(numbers, items)


@router.get("/feedback")
def feedback(
    sessions: Sessions,
    tab: Literal["flagged", "hidden", "kept", "all"] = "flagged",
    user_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[FeedbackRow]:
    """Ratings, newest first; ``user_id`` = given or received by them. Phone numbers in the words
    are masked."""
    return read_feedback(sessions, tab, user_id, limit, offset)
