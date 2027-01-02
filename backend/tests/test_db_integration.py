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
from tests.test_categories import SEEDED  # noqa: E402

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


# The 37 tables of doc 4 (0001_initial_schema).
DOC_4_TABLES = {
    "kernel.categories", "kernel.cities",
    "identity.consents", "identity.deletion_requests", "identity.devices",
    "identity.otp_challenges", "identity.sessions", "identity.user_roles",
    "identity.user_skills", "identity.users",
    "trust.kyc_submissions", "trust.police_checks",
    "media.files",
    "jobs.applications", "jobs.jobs",
    "payments.boosts", "payments.ledger_entries", "payments.orders", "payments.payments",
    "payments.price_book", "payments.refunds", "payments.unlocks", "payments.webhook_events",
    "chat.conversations", "chat.messages", "chat.participants",
    "reviews.ratings",
    "safety.blocks", "safety.reports", "safety.suspensions",
    "notify.inbox", "notify.preferences",
    "ops.audit_log", "ops.dead_letters", "ops.idempotency_keys", "ops.outbox",
    "ops.processed_events",
}  # fmt: skip
# Every table a later migration added. A new migration with a new table adds a line here,
# so a failing test names the table instead of only saying "45 != 42".
ADDED_BY_MIGRATIONS = {
    "0004_jobs_status_history": {"jobs.status_history"},
    "0007_chat_presence_and_dedupe": {"chat.presence"},
    "0009_strikes_and_apply_bans": {"safety.strikes", "safety.apply_bans"},
    "0012_password_login": {"identity.credentials"},
    "0014_referral_credits": {
        "payments.referral_codes", "payments.referrals", "payments.unlock_credits"
    },
    "0016_worker_plan": {
        "payments.plan_settings", "payments.plan_access", "payments.plan_grants"
    },
    "0020_worker_heartbeats": {"ops.worker_heartbeats"},
    "0021_hosted_kyc": {"trust.verification_checks"},
    "0024_disputes": {"safety.disputes", "safety.dispute_messages"},
    "0025_job_drafts": {"jobs.job_drafts"},
    "0026_saved_jobs": {"jobs.saved_jobs"},
    "0032_plan_options": {"payments.plan_options"},
    "0029_gig_invites": {"jobs.invites"},
    "0030_goals_availability": {"jobs.goals", "notify.availability"},
    "0031_rating_moderation": {"safety.signal_dismissals"},
    "0039_legal_holds": {"identity.legal_holds"},
    "0040_contact_changes": {"identity.contact_changes"},
    "0041_staff_second_step": {"identity.staff_second_step", "identity.staff_recovery_codes"},
    "0044_announcements": {"notify.announcements"},
    "0045_staff_notes": {"identity.staff_notes", "ops.queue_owners"},
    "0046_reminders": {"notify.reminders"},
}  # fmt: skip


def _dsn() -> str:
    return get_settings().database_url.replace("postgresql+asyncpg://", "postgresql://")


async def _fetch(sql: str, *args: object) -> list[asyncpg.Record]:
    conn = await asyncpg.connect(_dsn(), timeout=15)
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
    assert resp.json() == {"status": "ready", "checks": {"database": "ok", "schema": "ok"}}


def test_schema_matches_doc_4() -> None:
    # pg_class, not information_schema: we need to tell real tables from monthly partitions,
    # because the worker adds partitions every month (gigssy.workers.maintenance).
    tables = asyncio.run(
        _fetch(
            "select count(*) filter (where c.relispartition) as partitions, "
            "array_agg(n.nspname || '.' || c.relname) filter (where not c.relispartition) "
            "as names "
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
    expected = DOC_4_TABLES.union(*ADDED_BY_MIGRATIONS.values())
    actual = set(tables[0]["names"])
    # On failure pytest prints the set difference: the exact table missing or not listed.
    assert actual == expected, (
        f"missing: {sorted(expected - actual)}; not listed here: {sorted(actual - expected)}"
    )
    # doc 4 ships 6 partitions (2 months + DEFAULT, for 2 tables); the worker adds more
    assert tables[0]["partitions"] >= 6
    assert schemas[0]["n"] == 11


def test_seed_data_and_postgis_are_present() -> None:
    rows = asyncio.run(
        _fetch(
            "select (select count(*) from kernel.cities where code = 'BLR') as blr, "
            "(select count(*) from kernel.categories where code = any($1)) as categories, "
            "(select count(*) from payments.price_book where kind = 'boost_wide' "
            " and category_code = any($1)) as prices, "
            "postgis_lib_version() as postgis",
            list(SEEDED),  # the 21 migrated categories; tests may add their own beside them
        )
    )
    row = rows[0]
    assert row["blr"] == 1
    assert row["categories"] == len(SEEDED) == 21
    assert row["prices"] == len(SEEDED)
    assert row["postgis"].startswith("3.")
