"""Phase 3b: system refunds (BR-12 saga) and refund retries.

* ``source``: 'manual' refunds are requested by a staff member and need a SECOND staff member
  to approve (two-person rule, doc 4). 'system' refunds come from a policy, BR-12 "client
  cancels after unlock -> fee refunded in full", so no person requests them
  (``requested_by`` NULL) and they start approved.
* ``attempts`` / ``last_error``: doc 8 saga 1: a failed refund is retried; after 5 failures it
  becomes 'failed' and shows in the admin refund queue.
* ``refunds_one_system_per_payment``: the JobCancelled handler may run twice (at-least-once
  delivery); this index makes the second run insert nothing.

Revision ID: 0006_refunds_system_and_retries
Revises: 0005_orders_allow_fake_gateway
Create Date: 2026-11-30
"""

from __future__ import annotations

from alembic import op

revision: str = "0006_refunds_system_and_retries"
down_revision: str | None = "0005_orders_allow_fake_gateway"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE payments.refunds "
        "ADD COLUMN source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','system')), "
        "ADD COLUMN attempts smallint NOT NULL DEFAULT 0, "
        "ADD COLUMN last_error text, "
        "ALTER COLUMN requested_by DROP NOT NULL"
    )
    op.execute(
        "ALTER TABLE payments.refunds ADD CONSTRAINT refunds_requester_matches_source "
        "CHECK ((source = 'manual') = (requested_by IS NOT NULL))"
    )
    op.execute(
        "CREATE UNIQUE INDEX refunds_one_system_per_payment ON payments.refunds (payment_id) "
        "WHERE source = 'system'"
    )
    op.execute(
        "CREATE INDEX refunds_to_process ON payments.refunds (created_at) WHERE status = 'approved'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS payments.refunds_to_process")
    op.execute("DROP INDEX IF EXISTS payments.refunds_one_system_per_payment")
    op.execute(
        "ALTER TABLE payments.refunds DROP CONSTRAINT IF EXISTS refunds_requester_matches_source"
    )
    # System refunds have no requester; they can't satisfy NOT NULL, so they block a downgrade
    # on purpose (money history is never deleted). Only an empty or manual-only table goes back.
    op.execute(
        "ALTER TABLE payments.refunds ALTER COLUMN requested_by SET NOT NULL, "
        "DROP COLUMN last_error, DROP COLUMN attempts, DROP COLUMN source"
    )
