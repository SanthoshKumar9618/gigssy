"""S5: the daily clean-up and the indexes of migration 0023.

Old short-lived rows go, recent ones and anything still in use stay, money and audit rows are
never touched, and each new index is the one Postgres uses for its query. Most tests need the
local database. Running them deletes rows past their keeping time in the local DB, exactly
what the worker does there every day.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy import text

from gigssy.config import get_settings
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.workers.retention import RULES, Retention, delete_sql
from tests.test_unlocks import _db_ready

ALLOWED_TABLES = {
    "ops.outbox",
    "ops.processed_events",
    "ops.idempotency_keys",
    "identity.otp_challenges",
    "identity.sessions",
    "identity.contact_changes",
    "notify.inbox",
    "notify.reminders",
    "jobs.job_drafts",
    "jobs.saved_jobs",
}


# ---------------------------------------------------------------- no database needed
def test_only_short_lived_tables_are_ever_cleaned() -> None:
    tables = {r.table for r in RULES}
    assert tables == ALLOWED_TABLES
    assert not any(t.startswith("payments.") for t in tables)  # money is never deleted
    assert not {"ops.audit_log", "ops.dead_letters", "identity.users"} & tables


def test_each_batch_is_small_and_skips_rows_another_worker_holds() -> None:
    for rule in RULES:
        sql = delete_sql(rule)
        assert sql.startswith(f"DELETE FROM {rule.table} WHERE ({rule.key}) IN (SELECT")
        assert sql.endswith("LIMIT :n FOR UPDATE SKIP LOCKED)")


# ---------------------------------------------------------------- with the database
needs_db = pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")
OLD = "now() - interval '400 days'"


@pytest.fixture
def sf() -> Iterator[Any]:
    engine = create_sync_db_engine(get_settings().database_url)
    yield create_sync_session_factory(engine)
    engine.dispose()


@pytest.fixture
def user(sf: Any) -> Iterator[uuid.UUID]:
    uid = uuid.uuid4()
    with sf.begin() as s:
        s.execute(
            text(
                "INSERT INTO identity.users (id, phone_hash, phone_enc, display_name) "
                "VALUES (:u, :h, :e, 'Retention Test')"
            ),
            {"u": uid, "h": os.urandom(32), "e": os.urandom(16)},
        )
    yield uid
    with sf.begin() as s:  # sessions and inbox go with the user (ON DELETE CASCADE)
        s.execute(text("DELETE FROM ops.idempotency_keys WHERE user_id = :u"), {"u": uid})
        s.execute(text("DELETE FROM jobs.jobs WHERE client_id = :u"), {"u": uid})
        s.execute(text("DELETE FROM identity.users WHERE id = :u"), {"u": uid})


def _one(sf: Any, sql: str, **params: Any) -> Any:
    with sf() as s:
        return s.execute(text(sql), params).scalar()


@needs_db
def test_old_rows_go_and_rows_still_in_use_stay(sf: Any, user: uuid.UUID) -> None:
    ip = f"10.{uuid.uuid4().int % 250}.0.9"
    ev = {name: uuid.uuid4() for name in ("old", "new", "open")}
    with sf.begin() as s:
        q = lambda sql, **p: s.execute(text(sql), p)  # noqa: E731
        # Outbox: delivered long ago (goes), delivered today (stays), never delivered (stays).
        for name, published in (("old", OLD), ("new", "now()"), ("open", "NULL")):
            q(
                "INSERT INTO ops.outbox (event_id, event_type, aggregate_type, aggregate_id, "
                f"payload, occurred_at, published_at) VALUES (:e, 'S5Test', 'test', :e, '{{}}', "
                f"{OLD}, {published})",
                e=ev[name],
            )
        q(
            "INSERT INTO ops.processed_events (handler, event_id, processed_at) VALUES "
            f"('s5.old', :a, {OLD}), ('s5.new', :b, now())",
            a=ev["old"],
            b=ev["new"],
        )
        # Idempotency: old (goes), old but its request still running (stays), today (stays).
        q(
            "INSERT INTO ops.idempotency_keys (user_id, key, request_hash, created_at, "
            f"locked_until) VALUES (:u, 's5-old-key', '\\x00', {OLD}, NULL), "
            f"(:u, 's5-busy-key', '\\x00', {OLD}, now() + interval '1 minute'), "
            "(:u, 's5-new-key', '\\x00', now(), NULL)",
            u=user,
        )
        q(
            "INSERT INTO identity.otp_challenges (id, phone_hash, code_hash, expires_at, "
            f"request_ip, created_at) VALUES (:a, '\\x01', '\\x02', {OLD}, CAST(:ip AS inet), "
            f"{OLD}), (:b, '\\x01', '\\x02', now(), CAST(:ip AS inet), now())",
            a=uuid.uuid4(),
            b=uuid.uuid4(),
            ip=ip,
        )
        # Sessions: expired long ago (goes); revoked but not expired (stays: reuse detection).
        q(
            "INSERT INTO identity.sessions (id, user_id, family_id, refresh_token_hash, "
            f"expires_at, revoked_at, created_at) VALUES "
            f"(:a, :u, :a, :h1, {OLD}, NULL, {OLD}), "
            "(:b, :u, :b, :h2, now() + interval '20 days', now(), now())",
            a=uuid.uuid4(),
            b=uuid.uuid4(),
            u=user,
            h1=os.urandom(32),
            h2=os.urandom(32),
        )
        # Inbox: old and read (goes), old but unread (stays), read today (stays).
        for title, read_at, created in (
            ("old read", "now()", OLD),
            ("old unread", "NULL", OLD),
            ("new read", "now()", "now()"),
        ):
            q(
                "INSERT INTO notify.inbox (id, user_id, type, title, body, read_at, created_at) "
                f"VALUES (:i, :u, 's5_test', :t, 'x', {read_at}, {created})",
                i=uuid.uuid4(),
                u=user,
                t=title,
            )

        # A contact change made long ago (goes), made now, and one still waiting (both stay).
        for kind, state, at in (
            ("email", "applied", OLD),
            ("email", "applied", "now()"),
            ("phone", "requested", OLD),
        ):
            q(
                "INSERT INTO identity.contact_changes (id, user_id, kind, source, status, new_enc, "
                "requested_at, decided_at) VALUES (:i, :u, :k, 'self', :s, '\\x00', "
                f"{at}, CASE WHEN :s = 'requested' THEN NULL ELSE {at} END)",
                i=uuid.uuid4(),
                u=user,
                k=kind,
                s=state,
            )

        # A gig draft nobody saved for 30 days (goes) and one saved now (stays).
        for saved in (OLD, "now()"):
            q(
                "INSERT INTO jobs.job_drafts (id, client_id, step, form_enc, updated_at) "
                f"VALUES (:i, :u, 1, '\\x00', {saved})",
                i=uuid.uuid4(),
                u=user,
            )

        # A saved gig that was called off long ago (goes) and one called off just now (stays).
        for closed in (OLD, "now()"):
            gig = uuid.uuid4()
            q(
                "INSERT INTO jobs.jobs (id, client_id, category_code, city_code, title, "
                "description, pay_amount_paise, pay_unit, location, area_label, address_enc, "
                "starts_at, ends_at, slots, status, cancelled_at, updated_at) VALUES (:i, :u, "
                "'delivery', 'BLR', 'Called off', 'Retention test gig', 50000, 'fixed', "
                "ST_SetSRID(ST_MakePoint(65.5, -20.5), 4326)::geography, 'Test', '\\x00', "
                f"now(), now() + interval '1 hour', 1, 'cancelled', {closed}, {closed})",
                i=gig,
                u=user,
            )
            q("INSERT INTO jobs.saved_jobs (user_id, job_id) VALUES (:u, :i)", u=user, i=gig)

        # An own reminder from more than a year ago (goes) and one from today (stays).
        for at in (OLD, "now()"):
            q(
                "INSERT INTO notify.reminders (id, user_id, body, at, minutes_before, remind_at) "
                f"VALUES (:i, :u, 'x', {at}, 0, {at})",
                i=uuid.uuid4(),
                u=user,
            )

    removed = Retention(sf).run()

    assert _one(sf, "SELECT count(*) FROM notify.reminders WHERE user_id = :u", u=user) == 1
    assert _one(sf, "SELECT count(*) FROM jobs.saved_jobs WHERE user_id = :u", u=user) == 1
    changes = "SELECT count(*) FROM identity.contact_changes WHERE user_id = :u"
    assert _one(sf, changes, u=user) == 2
    drafts = "SELECT count(*) FROM jobs.job_drafts WHERE client_id = :u"
    assert _one(sf, drafts, u=user) == 1
    for label in RULES:
        assert removed.get(label.label, 0) >= 1, label.label  # every rule deleted its old row
    outbox = _one(
        sf,
        "SELECT array_agg(event_id ORDER BY seq) FROM ops.outbox WHERE event_type = 'S5Test'",
    )
    assert set(outbox) == {ev["new"], ev["open"]}
    assert _one(sf, "SELECT array_agg(handler) FROM ops.processed_events "
                "WHERE handler LIKE 's5.%'") == ["s5.new"]  # fmt: skip
    keys = _one(sf, "SELECT array_agg(key ORDER BY key) FROM ops.idempotency_keys "
                "WHERE user_id = :u", u=user)  # fmt: skip
    assert keys == ["s5-busy-key", "s5-new-key"]
    assert _one(sf, "SELECT count(*) FROM identity.otp_challenges "
                "WHERE request_ip = CAST(:ip AS inet)", ip=ip) == 1  # fmt: skip
    sessions = _one(sf, "SELECT count(*) FROM identity.sessions WHERE user_id = :u", u=user)
    assert sessions == 1
    titles = _one(sf, "SELECT array_agg(title ORDER BY title) FROM notify.inbox "
                  "WHERE user_id = :u", u=user)  # fmt: skip
    assert titles == ["new read", "old unread"]

    with sf.begin() as s:
        s.execute(text("DELETE FROM ops.processed_events WHERE handler LIKE 's5.%'"))
        s.execute(text("DELETE FROM ops.outbox WHERE event_type = 'S5Test'"))
        s.execute(text("DELETE FROM identity.otp_challenges WHERE request_ip = CAST(:ip AS inet)"),
                  {"ip": ip})  # fmt: skip


@needs_db
def test_money_rows_stay_however_old(sf: Any, user: uuid.UUID) -> None:
    order, payment, refund, txn, hook = (uuid.uuid4() for _ in range(5))
    with sf.begin() as s:
        q = lambda sql, **p: s.execute(text(sql), p)  # noqa: E731
        q(
            "INSERT INTO payments.orders (id, user_id, kind, application_id, amount_paise, "
            "gateway, status, idempotency_key, created_at, paid_at) VALUES "
            f"(:o, :u, 'unlock', :a, 4900, 'fake', 'paid', :k, {OLD}, {OLD})",
            o=order,
            u=user,
            a=uuid.uuid4(),
            k=f"s5-{order}",
        )
        q(
            "INSERT INTO payments.payments (id, order_id, gateway_payment_id, amount_paise, "
            f"status, captured_at, created_at) VALUES (:p, :o, :g, 4900, 'captured', {OLD}, {OLD})",
            p=payment,
            o=order,
            g=f"s5_{payment.hex}",
        )
        q(
            "INSERT INTO payments.ledger_entries (txn_id, order_id, account, direction, "
            f"amount_paise, created_at) VALUES (:t, :o, 'gateway_clearing', 'D', 4900, {OLD}), "
            f"(:t, :o, 'revenue_unlock', 'C', 4900, {OLD})",
            t=txn,
            o=order,
        )
        q(
            "INSERT INTO payments.refunds (id, payment_id, amount_paise, reason, status, "
            f"requested_by, created_at) VALUES (:r, :p, 100, 'goodwill', 'rejected', :u, {OLD})",
            r=refund,
            p=payment,
            u=user,
        )
        q(
            "INSERT INTO payments.webhook_events (id, gateway, event_id, event_type, "
            "signature_ok, payload, received_at, processed_at) VALUES "
            f"(:w, 'fake', :e, 'payment.captured', true, '{{}}', {OLD}, {OLD})",
            w=hook,
            e=f"s5_{hook.hex}",
        )

    Retention(sf).run()

    assert _one(sf, "SELECT count(*) FROM payments.orders WHERE id = :o", o=order) == 1
    assert _one(sf, "SELECT count(*) FROM payments.payments WHERE id = :p", p=payment) == 1
    assert _one(sf, "SELECT count(*) FROM payments.ledger_entries WHERE txn_id = :t", t=txn) == 2
    assert _one(sf, "SELECT count(*) FROM payments.refunds WHERE id = :r", r=refund) == 1
    assert _one(sf, "SELECT count(*) FROM payments.webhook_events WHERE id = :w", w=hook) == 1

    with sf.begin() as s:  # test rows only; the job itself never deletes these
        s.execute(text("DELETE FROM payments.webhook_events WHERE id = :w"), {"w": hook})
        s.execute(text("DELETE FROM payments.refunds WHERE id = :r"), {"r": refund})
        s.execute(text("DELETE FROM payments.ledger_entries WHERE txn_id = :t"), {"t": txn})
        s.execute(text("DELETE FROM payments.payments WHERE id = :p"), {"p": payment})
        s.execute(text("DELETE FROM payments.orders WHERE id = :o"), {"o": order})


@needs_db
def test_large_backlogs_go_in_several_small_batches(sf: Any) -> None:
    ip = f"10.{uuid.uuid4().int % 250}.1.9"
    with sf.begin() as s:
        for _ in range(5):
            s.execute(
                text(
                    "INSERT INTO identity.otp_challenges (id, phone_hash, code_hash, expires_at, "
                    f"request_ip, created_at) VALUES (:i, '\\x01', '\\x02', {OLD}, "
                    f"CAST(:ip AS inet), {OLD})"
                ),
                {"i": uuid.uuid4(), "ip": ip},
            )
    codes = tuple(r for r in RULES if r.table == "identity.otp_challenges")
    removed = Retention(sf, batch=2, max_batches=2, rules=codes).run()
    assert removed["one-time codes"] == 4  # stops after 2 batches of 2; the rest waits
    Retention(sf, batch=2, rules=codes).run()
    left = "SELECT count(*) FROM identity.otp_challenges WHERE request_ip = CAST(:ip AS inet)"
    assert _one(sf, left, ip=ip) == 0


# Each new index of migration 0023 with the query it is for, written as the code runs it.
# Sequential scans are switched off for the check: with a few test rows Postgres would read
# the whole tiny table anyway; this proves the index fits the query, so it is used once the
# table is big.
INDEX_QUERIES = {
    "otp_ip_recent": (
        "SELECT count(*) FROM identity.otp_challenges "
        "WHERE request_ip = CAST('10.0.0.1' AS inet) AND created_at >= now() - interval '1 hour'"
    ),
    "orders_unpaid": (
        "SELECT id FROM payments.orders WHERE status = 'created' "
        "AND created_at < now() - interval '15 minutes' ORDER BY created_at LIMIT 50"
    ),
    "refunds_payment": (
        "SELECT COALESCE(sum(amount_paise), 0) FROM payments.refunds "
        "WHERE payment_id = '00000000-0000-0000-0000-000000000001' AND status = 'processed'"
    ),
    "sessions_expiry": next(delete_sql(r) for r in RULES if r.table == "identity.sessions"),
    "inbox_read_age": next(delete_sql(r) for r in RULES if r.table == "notify.inbox"),
    "job_drafts_old": next(delete_sql(r) for r in RULES if r.table == "jobs.job_drafts"),
    "processed_events_age": next(delete_sql(r) for r in RULES if r.table == "ops.processed_events"),
}


@needs_db
@pytest.mark.parametrize("index", sorted(INDEX_QUERIES))
def test_explain_uses_the_new_index(sf: Any, index: str) -> None:
    with sf() as s, s.begin():
        s.execute(text("SET LOCAL enable_seqscan = off"))
        sql = INDEX_QUERIES[index].replace(":n", "1000")
        plan = "\n".join(s.execute(text(f"EXPLAIN {sql}")).scalars())  # plans, runs nothing
    assert index in plan, plan
