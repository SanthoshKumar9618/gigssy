"""DB_TARGET switch (local Docker <-> Supabase) and the Supabase pooler tenant-id check.

Pure unit tests: they only parse URLs, they never connect to either database.
"""

from __future__ import annotations

import pytest

from gigssy.config import DatabaseConfigError, check_supabase_pooler_url, resolve_database_url

LOCAL = "postgresql+asyncpg://gigssy:pw@localhost:5434/gigssy"
POOLER = "aws-0-ap-south-1.pooler.supabase.com"
SUPA = f"postgresql+asyncpg://postgres.abcdefghijkl:s3cret@{POOLER}:5432/postgres?ssl=require"


def test_default_target_is_the_local_database() -> None:
    env = {"DATABASE_URL": LOCAL, "SUPABASE_DATABASE_URL": SUPA}
    assert resolve_database_url(env) == LOCAL
    assert resolve_database_url({**env, "DB_TARGET": "local"}) == LOCAL
    assert resolve_database_url({**env, "DB_TARGET": ""}) == LOCAL


@pytest.mark.parametrize("target", ["supabase", "Supabase", " SUPABASE "])
def test_supabase_target_uses_the_supabase_url(target: str) -> None:
    env = {"DATABASE_URL": LOCAL, "SUPABASE_DATABASE_URL": SUPA, "DB_TARGET": target}
    assert resolve_database_url(env) == SUPA


def test_supabase_target_without_its_url_is_a_clear_error() -> None:
    with pytest.raises(DatabaseConfigError, match="SUPABASE_DATABASE_URL is not set"):
        resolve_database_url({"DATABASE_URL": LOCAL, "DB_TARGET": "supabase"})


def test_unknown_target_is_refused() -> None:
    with pytest.raises(DatabaseConfigError, match="use 'local' or 'supabase'"):
        resolve_database_url({"DATABASE_URL": LOCAL, "DB_TARGET": "docker"})


@pytest.mark.parametrize("user", ["postgres", "postgres.", "supabase.abcdefghijkl", "admin"])
def test_pooler_url_without_the_tenant_id_is_refused(user: str) -> None:
    url = f"postgresql+asyncpg://{user}:s3cret@{POOLER}:5432/postgres?ssl=require"
    with pytest.raises(DatabaseConfigError, match="tenant id") as err:
        check_supabase_pooler_url(url)
    assert "s3cret" not in str(err.value)


def test_pooler_transaction_port_is_refused() -> None:
    with pytest.raises(DatabaseConfigError, match="5432"):
        check_supabase_pooler_url(SUPA.replace(":5432/", ":6543/"))


@pytest.mark.parametrize(
    "url",
    [
        SUPA,
        LOCAL,
        "postgresql+asyncpg://postgres:pw@db.abcdefghijkl.supabase.co:5432/postgres",  # direct
        "postgresql://gigssy:pw@db:5432/gigssy",  # docker compose service name
    ],
)
def test_good_urls_pass(url: str) -> None:
    check_supabase_pooler_url(url)


def test_the_check_runs_on_the_selected_url() -> None:
    bad = SUPA.replace("postgres.abcdefghijkl", "postgres")
    env = {"DATABASE_URL": LOCAL, "SUPABASE_DATABASE_URL": bad}
    assert resolve_database_url(env) == LOCAL  # not selected, not checked
    with pytest.raises(DatabaseConfigError):
        resolve_database_url({**env, "DB_TARGET": "supabase"})


def test_test_runs_refuse_a_remote_database(monkeypatch: pytest.MonkeyPatch) -> None:
    """tests/conftest.py stops pytest before any test touches Supabase."""
    from gigssy.config import get_settings
    from tests.conftest import _refuse_remote_database

    monkeypatch.setenv("DATABASE_URL", SUPA)
    monkeypatch.setenv("DB_TARGET", "supabase")
    get_settings.cache_clear()
    try:
        with pytest.raises(pytest.exit.Exception, match="Refusing to run tests"):
            _refuse_remote_database()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
