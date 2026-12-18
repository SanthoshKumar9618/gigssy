"""Missing indexes + indexes for the daily clean-up (S5, 18 Dec 2026).

Indexes for queries that run today (finding D8):

* ``otp_ip_recent``: "at most 10 codes per IP per hour" counted every code request by
  reading the whole ``identity.otp_challenges`` table.
* ``orders_unpaid``: payment reconciliation looks for unpaid orders every 15 minutes; only
  ``status = 'created'`` rows are in this partial index, so it stays tiny.
* ``refunds_payment``: "how much of this payment is refunded" runs on every refund request
  and in the admin payments list; ``payments.refunds`` had no index on ``payment_id``.

Indexes for the daily clean-up (``gigssy.workers.retention``, finding D7), so each batch
reads only old rows instead of the whole table:

* ``sessions_expiry``: sessions that expired more than 7 days ago.
* ``inbox_read_age``: read inbox items older than 90 days (partial: unread rows are kept).
* ``processed_events_age``: "handler X finished event Y" marks older than 30 days.

The outbox and one-time code tables keep only 7 days of rows, so their clean-up needs no
index of its own; ``ops.idempotency_keys`` already has ``idem_expiry``.

Plain ``CREATE INDEX`` (it blocks writes to the table while it builds): these tables are
small today. On a big live table use ``CREATE INDEX CONCURRENTLY`` inside
``op.get_context().autocommit_block()``.

Revision ID: 0023_retention_indexes
Revises: 0022_outbox_claims_retries
Create Date: 2026-12-18
"""

from __future__ import annotations

from alembic import op

revision: str = "0023_retention_indexes"
down_revision: str | None = "0022_outbox_claims_retries"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

# (name, definition). One op.execute per statement: asyncpg refuses several in one.
INDEXES: tuple[tuple[str, str], ...] = (
    (
        "identity.otp_ip_recent",
        "ON identity.otp_challenges (request_ip, created_at) WHERE request_ip IS NOT NULL",
    ),
    ("payments.orders_unpaid", "ON payments.orders (created_at) WHERE status = 'created'"),
    ("payments.refunds_payment", "ON payments.refunds (payment_id)"),
    ("identity.sessions_expiry", "ON identity.sessions (expires_at)"),
    ("notify.inbox_read_age", "ON notify.inbox (created_at) WHERE read_at IS NOT NULL"),
    ("ops.processed_events_age", "ON ops.processed_events (processed_at)"),
)


def upgrade() -> None:
    for name, definition in INDEXES:
        op.execute(f"CREATE INDEX {name.split('.')[1]} {definition}")


def downgrade() -> None:
    for name, _definition in reversed(INDEXES):
        op.execute(f"DROP INDEX IF EXISTS {name}")
