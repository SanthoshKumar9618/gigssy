"""Test-run guard: the suite only ever touches the local Docker database.

Tests create and delete rows freely, so a window switched to Supabase (``DB_TARGET=supabase``
or a Supabase ``DATABASE_URL``) must never run them. This runs before any test module loads.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from urllib.parse import urlsplit

import pytest

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db"}

# Most tests drive sign-up and sign-in with texted codes (ConsoleOtpSender). Pin that channel
# for the whole run, whatever backend/.env says; the email-code tests (tests/test_email_codes.py)
# switch to OTP_CHANNEL=email for their own app. Set before any Settings object is made.
os.environ["OTP_CHANNEL"] = "sms"
os.environ["EMAIL_PROVIDER"] = "console"
# No Redis for the suite (S7/S8), whatever backend/.env says: hundreds of requests from one
# test client would hit the rate limits, and a cached /v1/meta would hide rows tests change by
# SQL. tests/test_rate_limit.py and tests/test_meta_cache.py give their own app a store.
os.environ["REDIS_URL"] = ""


def _refuse_remote_database() -> None:
    os.environ.pop("DB_TARGET", None)  # tests never follow the Supabase switch
    os.environ["DATABASE_DIRECT_URL"] = ""  # nor a second address from backend/.env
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


def _plan_model(model: str | None = None) -> str | None:
    """Read (and, given ``model``, set) payments.plan_settings.unlock_model on the local DB.
    None when the DB or the table isn't there (the DB tests then skip themselves)."""
    import asyncio

    from gigssy.config import get_settings

    async def run() -> str | None:
        import asyncpg

        dsn = get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")
        conn = await asyncpg.connect(dsn, timeout=3)
        try:
            if await conn.fetchval("SELECT to_regclass('payments.plan_settings')") is None:
                return None
            if model is not None:
                await conn.execute("UPDATE payments.plan_settings SET unlock_model = $1", model)
            value = await conn.fetchval("SELECT unlock_model FROM payments.plan_settings")
            return None if value is None else str(value)
        finally:
            await conn.close()

    try:
        return asyncio.run(run())
    except Exception:
        return None


@pytest.fixture(autouse=True, scope="session")
def _pay_per_unlock_by_default() -> Iterator[None]:
    """The worker plan (0016) makes unlocks free for plan holders. Most payment tests cover
    the pay-per-unlock model, which the admin can still switch back to, so the suite runs in
    that model; ``tests/test_plan.py`` switches the plan on for its own tests. The setting
    found at the start is put back at the end."""
    before = _plan_model()
    if before is not None:
        _plan_model("per_unlock")
    yield
    if before is not None:
        _plan_model(before)
