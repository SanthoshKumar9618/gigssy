"""Daily clean-up of short-lived rows (S5, finding D7).

Without it these tables only grow: every code request, sign-in, alert and event adds rows
that nobody reads after a few days. Each rule deletes in batches of ``BATCH`` rows, one
short transaction per batch, so the job never holds locks for long, never meets the 3 s
statement limit, and other work (sign-ins, the relay) keeps running in between.
``FOR UPDATE SKIP LOCKED``: two workers running it at once share the rows instead of
waiting for each other.

What stays, on purpose: money (``payments.*``: orders, payments, refunds, ledger, webhook
events), the append-only ``ops.audit_log``, dead letters, unread inbox items, events not
yet delivered, and accounts (erasure has its own DPDP flow). Only the tables in ``RULES``
are ever touched; ``tests/test_retention.py`` checks that list.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

logger = get_logger(__name__)

BATCH = 1_000
MAX_BATCHES = 200  # at most 200,000 rows per rule per run; the rest waits for tomorrow


@dataclass(frozen=True)
class Rule:
    label: str
    table: str
    key: str  # primary key column(s), to point the DELETE at the batch picked
    old: str  # which rows are past keeping; constant SQL from code, never from input


RULES: tuple[Rule, ...] = (
    # Delivered events. Still-open (published_at IS NULL) rows are never deleted, and an
    # admin replay of a dead letter works without its outbox row (it keeps the payload).
    Rule(
        "delivered outbox events",
        "ops.outbox",
        "seq",
        "published_at < now() - interval '7 days'",
    ),
    # "Handler X finished event Y": needed only while the event can still be retried
    # (about 3 h) or is still in the outbox (7 days).
    Rule(
        "handled-event marks",
        "ops.processed_events",
        "handler, event_id",
        "processed_at < now() - interval '30 days'",
    ),
    # A retry with the same key is answered from here for 24 h; a request still running
    # (locked_until in the future) keeps its key.
    Rule(
        "idempotency keys",
        "ops.idempotency_keys",
        "user_id, key",
        "created_at < now() - interval '24 hours' "
        "AND (locked_until IS NULL OR locked_until < now())",
    ),
    # One-time codes live 5 minutes; the per-phone and per-IP limits look back 1 hour.
    Rule(
        "one-time codes",
        "identity.otp_challenges",
        "id",
        "created_at < now() - interval '7 days'",
    ),
    # An expired refresh token is refused anyway; 7 days extra keeps recent history for
    # support and the data export.
    Rule(
        "expired sessions",
        "identity.sessions",
        "id",
        "expires_at < now() - interval '7 days'",
    ),
    Rule(
        "read inbox items",
        "notify.inbox",
        "id",
        "read_at IS NOT NULL AND created_at < now() - interval '90 days'",
    ),
    # Own reminders: the calendar keeps showing them for a year.
    Rule(
        "old reminders",
        "notify.reminders",
        "id",
        "at < now() - interval '365 days'",
    ),
    # A4: long enough for "that wasn't me"; the audit log keeps who and when, without addresses.
    Rule(
        "old contact changes",
        "identity.contact_changes",
        "id",
        "status <> 'requested' AND decided_at < now() - interval '180 days'",
    ),
    # 6.4: the app tells people "deleted after 30 days" (jobs/infra/drafts.py KEEP_DAYS).
    Rule(
        "gig drafts",
        "jobs.job_drafts",
        "id",
        "updated_at < now() - interval '30 days'",
    ),
    # 6.5: the app says a closed gig leaves the saved list a day later (jobs/infra/saved.py).
    Rule(
        "saved gigs that closed",
        "jobs.saved_jobs",
        "user_id, job_id",
        "job_id IN (SELECT id FROM jobs.jobs "
        "WHERE status <> 'open' AND updated_at < now() - interval '1 day')",
    ),
)


def delete_sql(rule: Rule) -> str:
    return (
        f"DELETE FROM {rule.table} WHERE ({rule.key}) IN ("
        f"SELECT {rule.key} FROM {rule.table} WHERE {rule.old} "
        "LIMIT :n FOR UPDATE SKIP LOCKED)"
    )


@dataclass
class Retention:
    session_factory: sessionmaker[Session]
    batch: int = BATCH
    max_batches: int = MAX_BATCHES
    rules: tuple[Rule, ...] = RULES

    def run(self) -> dict[str, int]:
        """Delete old rows rule by rule. Returns how many went per rule (only those > 0)."""
        removed: dict[str, int] = {}
        for rule in self.rules:
            sql = text(delete_sql(rule))
            total = 0
            try:
                for _ in range(self.max_batches):
                    with self.session_factory.begin() as s:  # one short transaction per batch
                        result = s.execute(sql, {"n": self.batch})
                    count = int(getattr(result, "rowcount", 0) or 0)
                    total += count
                    if count < self.batch:  # nothing more to do for this rule
                        break
            except Exception:  # one table's problem must not stop the others' clean-up
                logger.exception("retention_rule_failed", extra={"table": rule.table})
            if total:
                removed[rule.label] = total
        return removed
