"""The API and worker print which database they use, without user or password."""

from __future__ import annotations

from gigssy.shared.db import database_label


def test_local_and_supabase_are_named_without_secrets() -> None:
    local = database_label("postgresql+asyncpg://gigssy:pw1@localhost:5434/gigssy")
    cloud = database_label(
        "postgresql+asyncpg://postgres.abc:pw2@aws-0-x.pooler.supabase.com:5432/postgres?ssl=require"
    )
    assert local == "localhost:5434 (LOCAL Docker)"
    assert cloud == "aws-0-x.pooler.supabase.com:5432 (Supabase)"
    for label in (local, cloud):
        assert "pw" not in label and "gigssy:" not in label and "postgres." not in label
