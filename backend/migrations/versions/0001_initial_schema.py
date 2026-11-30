"""Initial Postgres 16 + PostGIS schema (doc 4).

37 tables + 6 monthly partitions (43 CREATE TABLEs) and 1 view, across 11 schemas,
plus seed data for kernel.cities, kernel.categories and payments.price_book.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-11-28
"""

from __future__ import annotations

from pathlib import Path

from alembic import op

revision: str = "0001_initial_schema"
down_revision: str | None = None
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

_SCHEMA_PATH = Path(__file__).resolve().parents[2] / "sql" / "gigssy_schema.sql"


def _run_sql_script(sql: str) -> None:
    """Run a multi-statement script inside Alembic's transaction.

    asyncpg sends every SQLAlchemy statement as a prepared statement, and Postgres
    rejects prepared statements that contain more than one command. asyncpg's own
    ``Connection.execute(script)`` (no parameters) uses the simple-query protocol,
    which accepts a whole script, so we hand the file to the raw driver connection.
    """
    bind = op.get_bind()
    if bind.dialect.driver == "asyncpg":
        import sqlalchemy.util as sa_util

        await_ = getattr(sa_util, "await_", None) or sa_util.await_only
        await_(bind.connection.driver_connection.execute(sql))
    else:
        bind.exec_driver_sql(sql)


def upgrade() -> None:
    _run_sql_script(_SCHEMA_PATH.read_text(encoding="utf-8"))


def downgrade() -> None:
    for schema in (
        "ops",
        "notify",
        "safety",
        "reviews",
        "chat",
        "payments",
        "jobs",
        "trust",
        "media",
        "identity",
        "kernel",
    ):
        op.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE;")
