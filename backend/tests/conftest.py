"""Test-run guard: the suite only ever touches the local Docker database.

Tests create and delete rows freely, so a window switched to Supabase (``DB_TARGET=supabase``
or a Supabase ``DATABASE_URL``) must never run them. This runs before any test module loads.
"""

from __future__ import annotations

import os
from urllib.parse import urlsplit

import pytest

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "db"}

# Most tests drive sign-up and sign-in with texted codes (ConsoleOtpSender). Pin that channel
# for the whole run, whatever backend/.env says; the email-code tests (tests/test_email_codes.py)
# switch to OTP_CHANNEL=email for their own app. Set before any Settings object is made.
os.environ["OTP_CHANNEL"] = "sms"
os.environ["MSG91_WIDGET"] = ""  # off, whatever backend/.env says; its own tests turn it on
os.environ["EMAIL_PROVIDER"] = "console"
# No Redis for the suite (S7/S8), whatever backend/.env says: hundreds of requests from one
# test client would hit the rate limits, and a cached /v1/meta would hide rows tests change by
# SQL. tests/test_rate_limit.py and tests/test_meta_cache.py give their own app a store.
os.environ["REDIS_URL"] = ""
# Addresses stay locked until an unlock, whatever backend/.env says; tests/test_address_access.py
# turns the date on for its own app.
os.environ["ADDRESS_VISIBLE_FROM"] = ""
# Hosted KYC runs on the mock, whatever backend/.env says: with KYC_PROVIDER=cashfree there the
# suite would call the real Cashfree. tests/test_cashfree_kyc.py builds its own provider.
os.environ["KYC_PROVIDER"] = "mock"
for _name in (
    "KYC_RETURN_URL",
    "KYC_APP_LINK",
    "CASHFREE_KYC_CLIENT_ID",
    "CASHFREE_KYC_CLIENT_SECRET",
):
    os.environ[_name] = ""
os.environ["CASHFREE_KYC_ENV"] = "sandbox"
# Payments run on the fake gateway for the same reason; tests/test_cashfree_pg.py builds its own.
os.environ["PAYMENT_GATEWAY"] = "fake"
os.environ["CASHFREE_PG_CLIENT_ID"] = os.environ["CASHFREE_PG_CLIENT_SECRET"] = ""
os.environ["CASHFREE_PG_ENV"] = "sandbox"
# No real pushes, texts, uploads, map calls or error reports either: with PUSH_PROVIDER=fcm in
# backend/.env the suite used the real Firebase project (28 Dec 2026). Tests of those adapters
# build their own with a fake client.
os.environ["PUSH_PROVIDER"] = "console"
os.environ["SMS_PROVIDER"] = "console"
os.environ["STORAGE_BACKEND"] = "local"
os.environ["MAP_GEOCODING_PROVIDER"] = os.environ["MAP_ROUTING_PROVIDER"] = "none"
for _name in (
    "FCM_PROJECT_ID",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GRAPHHOPPER_API_KEY",
    "SENTRY_DSN",
):
    os.environ[_name] = ""
os.environ["POLICE_CHECKS_ENABLED"] = "true"  # the same: off for people, the code stays tested
# Off here: hundreds of tests use a staff token right after sign-in. tests/test_second_step.py
# turns it on for its own app, and checks that staging and production refuse to start without it.
os.environ["STAFF_SECOND_STEP"] = "false"
os.environ["AUTOPAY_ENABLED"] = "true"  # off for people; the code behind it stays tested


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
        conn = await asyncpg.connect(dsn, timeout=15)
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
