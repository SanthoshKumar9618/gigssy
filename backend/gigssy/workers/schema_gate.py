"""The worker waits for this code's migration before it handles events (S6).

On Railway the API and the worker deploy from the same commit, but only the API's
pre-deploy command runs ``alembic upgrade head`` (two runs at once could collide). The new
worker can start first. Its handlers would then meet a column that isn't there yet; that
error is not a short failure, so S4 would park those events as dead letters. So the worker
waits, saying why, until the schema is not behind. A database *ahead* of this code (a
newer release already migrated it) is fine, as for ``/readyz``.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import TYPE_CHECKING

from sqlalchemy import text
from sqlalchemy.exc import ProgrammingError

from gigssy.shared.observability import get_logger
from gigssy.shared.schema_version import CodeRevisions, code_revisions, schema_problem

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

logger = get_logger(__name__)

WAIT_SECONDS = 600.0  # then exit, so the host restarts the worker and says it failed
CHECK_EVERY = 5.0


class SchemaBehind(RuntimeError):
    """The migration this code needs never arrived."""


def database_revision_sync(session_factory: sessionmaker[Session]) -> str | None:
    with session_factory() as s:
        try:
            value = s.execute(text("SELECT version_num FROM alembic_version LIMIT 1")).scalar()
        except ProgrammingError:  # no alembic_version table: never migrated
            return None
    return None if value is None else str(value)


def wait_for_schema(
    session_factory: sessionmaker[Session],
    code: CodeRevisions | None = None,
    wait_seconds: float = WAIT_SECONDS,
    every: float = CHECK_EVERY,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> None:
    code = code or code_revisions()
    deadline = clock() + wait_seconds
    said = ""
    while True:
        try:
            problem = schema_problem(database_revision_sync(session_factory), code)
        except Exception as exc:  # database not reachable yet: keep waiting
            problem = f"database not reachable ({type(exc).__name__})"
        if problem is None:
            if said:
                logger.info("[worker] schema up to date; starting")
            return
        if problem != said:  # one line per new reason, not one every 5 s
            logger.warning(f"[worker] waiting for the schema: {problem}")
            said = problem
        if clock() >= deadline:
            raise SchemaBehind(problem)
        sleep(every)
