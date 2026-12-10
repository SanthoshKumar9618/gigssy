"""The schema check that turns 'column ... does not exist' into one clear instruction."""

from __future__ import annotations

from dataclasses import replace

from fastapi.testclient import TestClient

from gigssy.config import get_settings
from gigssy.shared.schema_version import (
    MIGRATIONS_DIR,
    CodeRevisions,
    code_revisions,
    is_ahead,
    schema_problem,
)

CODE = CodeRevisions("0013_x", frozenset({"0011_a", "0012_b", "0013_x"}))


def test_up_to_date_is_fine() -> None:
    assert schema_problem("0013_x", CODE) is None


def test_behind_says_which_command_fixes_it() -> None:
    msg = schema_problem("0012_b", CODE)
    assert msg is not None and "0012_b" in msg and "0013_x" in msg
    assert "alembic upgrade head" in msg


def test_never_migrated_is_behind() -> None:
    assert "no migrations" in (schema_problem(None, CODE) or "")


def test_ahead_is_not_a_problem_during_a_rolling_deploy() -> None:
    assert schema_problem("0014_new", CODE) is None
    assert is_ahead("0014_new", CODE) and not is_ahead("0012_b", CODE)


def test_no_migrations_folder_skips_the_check() -> None:
    assert schema_problem("anything", None) is None


def test_the_real_head_is_the_newest_migration() -> None:
    """Alembic's head must be the highest-numbered migration file, and every file must be in
    one chain. Read from disk, so a new migration needs no edit here; a migration whose
    ``down_revision`` points at the wrong parent (two heads, or one left out) fails."""
    code = code_revisions()
    assert code is not None
    files = sorted(p.stem for p in (MIGRATIONS_DIR / "versions").glob("[0-9][0-9][0-9][0-9]_*.py"))
    assert code.head == files[-1]
    assert code.known == frozenset(files)


def test_readyz_is_503_with_the_fix_when_the_schema_is_behind(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    import gigssy.main as main

    monkeypatch.setattr(
        main, "code_revisions", lambda: CodeRevisions("9999_future", CODE.known | {"9999_future"})
    )

    async def at_0013(_factory: object) -> str:
        return "0013_x"

    monkeypatch.setattr(main, "database_revision", at_0013)
    monkeypatch.setattr(main, "check_db_ready", lambda _f: _ready())
    app = main.create_app(replace(get_settings(), app_env="test"))
    with TestClient(app) as client:
        resp = client.get("/readyz")
    assert resp.status_code == 503
    body = resp.json()
    assert body["checks"] == {"database": "ok", "schema": "behind"}
    assert "alembic upgrade head" in body["detail"]


async def _ready() -> bool:
    return True
