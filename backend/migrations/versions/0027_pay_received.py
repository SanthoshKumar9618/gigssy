"""The worker's own note that a finished gig was paid (redesign step 6.6).

Gig pay goes from the client straight to the worker; Gigssy never sees it. So this is not a
payment record, only the worker's tick, and nothing in Payments or the ledger reads it.

Revision ID: 0027_pay_received
Revises: 0026_saved_jobs
Create Date: 2026-12-23
"""

from __future__ import annotations

from alembic import op

revision: str = "0027_pay_received"
down_revision: str | None = "0026_saved_jobs"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE jobs.applications ADD COLUMN pay_received_at timestamptz, "
        "ADD CONSTRAINT applications_pay_after_work "
        "CHECK (pay_received_at IS NULL OR status = 'completed')"
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE jobs.applications DROP CONSTRAINT applications_pay_after_work, "
        "DROP COLUMN pay_received_at"
    )
