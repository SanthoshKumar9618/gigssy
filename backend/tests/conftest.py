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


_refuse_remote_database()
