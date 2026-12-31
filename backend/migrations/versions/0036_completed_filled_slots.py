"""Completed gigs show how many people did them (30 Dec 2026).

Until now completing a gig saved ``filled_slots = 0``: only accepted and unlocked applications
counted, and completing moves them on. The code counts completed ones now; this corrects the
rows already saved. No column changes.

``jobs_touch`` is off for the correction: saved gigs that closed long ago are hidden by
``updated_at``, and a new one would show them again for a day.

Revision ID: 0036_completed_filled_slots
Revises: 0035_kyc_end_reason
"""

from __future__ import annotations

from alembic import op

revision: str = "0036_completed_filled_slots"
down_revision: str | None = "0035_kyc_end_reason"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE jobs.jobs DISABLE TRIGGER jobs_touch")
    op.execute(
        """
        UPDATE jobs.jobs j SET filled_slots = done.people
        FROM (
            SELECT job_id, count(*) AS people FROM jobs.applications
            WHERE status = 'completed' GROUP BY job_id
        ) done
        WHERE done.job_id = j.id AND j.status = 'completed' AND j.filled_slots <> done.people
        """
    )
    op.execute("ALTER TABLE jobs.jobs ENABLE TRIGGER jobs_touch")


def downgrade() -> None:
    """Nothing to undo: the older code reads the right numbers just as well."""
