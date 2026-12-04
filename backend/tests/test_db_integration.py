"""Integration tests against a real Postgres + PostGIS (doc 4 schema applied).

Run locally with `docker compose up -d db` and `alembic upgrade head` first. CI provides a
PostGIS service and runs the migration. Skipped automatically when no database answers.
"""

from __future__ import annotations

import asyncio

import pytest

asyncpg = pytest.importorskip("asyncpg")
from fastapi.testclient import TestClient  # noqa: E402

from gigssy.config import get_settings  # noqa: E402
from gigssy.main import create_app  # noqa: E402

GIGSSY_SCHEMAS = [
    "kernel",
    "identity",
    "trust",
    "media",
    "jobs",
    "payments",
    "chat",
    "reviews",
    "safety",
    "notify",
    "ops",
]


def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


async def _fetch(sql: str, *args: object) -> list[asyncpg.Record]:
    conn = await asyncpg.connect(_dsn(), timeout=3)
    try:
        return list(await conn.fetch(sql, *args))
    finally:
        await conn.close()


def _db_available() -> bool:
    try:
        rows = asyncio.run(_fetch("select to_regclass('kernel.cities') is not null as ok"))
    except Exception:
        return False
    return bool(rows and rows[0]["ok"])


pytestmark = pytest.mark.skipif(
    not _db_available(), reason="no Postgres with the Gigssy schema reachable at DATABASE_URL"
)


def test_readyz_is_ready_against_real_database() -> None:
    with TestClient(create_app()) as client:
        resp = client.get("/readyz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ready", "checks": {"database": "ok"}}


def test_schema_matches_doc_4() -> None:
    # pg_class, not information_schema: we need to tell real tables from monthly partitions,
    # because the worker adds partitions every month (gigssy.workers.maintenance).
    tables = asyncio.run(
        _fetch(
            "select count(*) filter (where not c.relispartition) as n, "
            "count(*) filter (where c.relispartition) as partitions "
            "from pg_class c join pg_namespace n on n.oid = c.relnamespace "
            "where c.relkind in ('r', 'p') and n.nspname = any($1::text[])",
            GIGSSY_SCHEMAS,
        )
    )
    schemas = asyncio.run(
        _fetch(
            "select count(*) as n from information_schema.schemata "
            "where schema_name = any($1::text[])",
            GIGSSY_SCHEMAS,
        )
    )
    # doc 4: 37 tables + jobs.status_history (0004) + chat.presence (0007)
    # + safety.strikes and safety.apply_bans (0009) + identity.credentials (0012) = 42
    assert tables[0]["n"] == 42
    # doc 4 ships 6 partitions (2 months + DEFAULT, for 2 tables); the worker adds more
    assert tables[0]["partitions"] >= 6
    assert schemas[0]["n"] == 11


def test_seed_data_and_postgis_are_present() -> None:
    rows = asyncio.run(
        _fetch(
            "select (select count(*) from kernel.cities where code = 'BLR') as blr, "
            "(select count(*) from kernel.categories) as categories, "
            "(select count(*) from payments.price_book where kind = 'unlock') as prices, "
            "postgis_lib_version() as postgis"
        )
    )
    row = rows[0]
    assert row["blr"] == 1
    assert row["categories"] == 7
    assert row["prices"] == 7
    assert row["postgis"].startswith("3.")
