"""Is the database schema as new as this code? (Alembic revision check.)

New code that reads a column a migration hasn't added yet fails deep inside a query
(``column "voided_at" does not exist``). This module turns that into one clear sentence, used
by ``/readyz`` (not ready while the schema is BEHIND), the API's startup line and the test
guard in ``tests/conftest.py``.

Only "behind" blocks readiness. A database AHEAD of this code (a revision it doesn't know) is
normal during a rolling deploy, where migrations run first and old instances keep serving:
blocking them would take the whole service down.
"""

from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"


@dataclass(frozen=True)
class CodeRevisions:
    head: str
    known: frozenset[str]


@lru_cache(maxsize=1)
def code_revisions(migrations_dir: Path = MIGRATIONS_DIR) -> CodeRevisions | None:
    """The newest migration in this code base and every older one; None if the migrations
    folder isn't shipped (then the check is skipped, never guessed)."""
    if not (migrations_dir / "versions").is_dir():
        return None
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    cfg = Config()
    cfg.set_main_option("script_location", str(migrations_dir))
    script = ScriptDirectory.from_config(cfg)
    head = script.get_current_head()
    if head is None:
        return None
    return CodeRevisions(head, frozenset(r.revision for r in script.walk_revisions()))


def schema_problem(db_revision: str | None, code: CodeRevisions | None) -> str | None:
    """None when the schema is fine for this code; otherwise what to do about it."""
    if code is None or db_revision == code.head:
        return None
    if db_revision is None:
        return (
            f"the database has no migrations applied; this code needs {code.head}. "
            "Run: alembic upgrade head"
        )
    if db_revision in code.known:
        return (
            f"the database is at {db_revision}; this code needs {code.head}. "
            "Run: alembic upgrade head"
        )
    return None  # ahead of this code: a newer release migrated it (see the module docstring)


def is_ahead(db_revision: str | None, code: CodeRevisions | None) -> bool:
    return code is not None and db_revision is not None and db_revision not in code.known


_REVISION_SQL = "SELECT version_num FROM alembic_version LIMIT 1"


async def database_revision(session_factory: Any) -> str | None:
    """The revision Alembic recorded in this database (None = never migrated)."""
    from sqlalchemy import text
    from sqlalchemy.exc import ProgrammingError

    async with session_factory() as session:
        try:
            value = (await session.execute(text(_REVISION_SQL))).scalar_one_or_none()
        except ProgrammingError:  # no alembic_version table at all
            return None
    return None if value is None else str(value)
