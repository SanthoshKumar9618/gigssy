"""Phase 2c: partial index for the BR-17 expiry sweep.

The sweep asks "open jobs with no filled slot whose start time has passed". The existing
``jobs_expiry`` index is on ``ends_at`` (a different question), so without this one every
5-minute sweep would scan all open jobs. Partial = only the rows the sweep can ever want.

Revision ID: 0003_jobs_due_expiry_index
Revises: 0002_notify_alert_location
Create Date: 2026-11-30
"""

from __future__ import annotations

from alembic import op

revision: str = "0003_jobs_due_expiry_index"
down_revision: str | None = "0002_notify_alert_location"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "CREATE INDEX jobs_due_expiry ON jobs.jobs (starts_at) "
        "WHERE status = 'open' AND filled_slots = 0"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS jobs.jobs_due_expiry")
