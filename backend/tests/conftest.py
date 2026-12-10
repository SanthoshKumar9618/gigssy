"""Test-run guard: the suite only ever touches the local Docker database.

Tests create and delete rows freely, so a window switched to Supabase (``DB_TARGET=supabase``
or a Supabase ``DATABASE_URL``) must never run them. This runs before any test module loads.
"""

from __future__ import annotations

import os
from urllib.parse import urlsplit

import pytest

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db"}


def _refuse_remote_database() -> None:
    os.environ.pop("DB_TARGET", None)  # tests never follow the Supabase switch
    from gigssy.config import get_settings

    get_settings.cache_clear()
    url = get_settings().database_url
    host = urlsplit(url.replace("+asyncpg", "").replace("+psycopg", "")).hostname or "?"
    if host not in LOCAL_HOSTS:
        pytest.exit(
            f"Refusing to run tests: DATABASE_URL points at {host}, not the local Docker DB. "
            "Open a fresh terminal (or `Remove-Item Env:DATABASE_URL`) and run pytest again.",
            returncode=2,
        )


def _refuse_old_schema() -> None:
    """New code + an old local DB fails deep in a query (`column ... does not exist`) in
    whichever tests touch it. Stop once, up front, and say which command fixes it."""
    import asyncio

    from gigssy.config import get_settings
    from gigssy.shared.schema_version import code_revisions, schema_problem

    async def revision() -> str | None:
        import asyncpg

        dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
        conn = await asyncpg.connect(dsn, timeout=3)
        try:
            value = await conn.fetchval("SELECT version_num FROM alembic_version LIMIT 1")
        except asyncpg.UndefinedTableError:
            value = None
        finally:
            await conn.close()
        return None if value is None else str(value)

    try:
        rev = asyncio.run(revision())
    except Exception:
        return  # Docker DB not running: the DB tests skip themselves
    problem = schema_problem(rev, code_revisions())
    if problem:
        pytest.exit(
            f"Local test database is behind: {problem} (in backend/, with nothing in "
            "$env:DATABASE_URL so it uses the local Docker DB).",
            returncode=2,
        )


_refuse_remote_database()
_refuse_old_schema()
