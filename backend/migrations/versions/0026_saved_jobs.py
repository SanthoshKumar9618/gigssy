"""Saved gigs (redesign step 6.5): the gigs a worker keeps for later.

* One row per person and gig, so saving twice is harmless.
* ``reminded_for`` holds the start time the "starts in 2 hours" reminder was sent for. If the
  client moves the start, the times differ and the person is reminded again.
* ``saved_jobs_gig`` serves the reminder search and the clean-up, which both come from the gig.

Revision ID: 0026_saved_jobs
Revises: 0025_job_drafts
Create Date: 2026-12-23
"""

from __future__ import annotations

from alembic import op

revision: str = "0026_saved_jobs"
down_revision: str | None = "0025_job_drafts"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE jobs.saved_jobs (
          user_id      uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          job_id       uuid NOT NULL REFERENCES jobs.jobs(id) ON DELETE CASCADE,
          created_at   timestamptz NOT NULL DEFAULT now(),
          reminded_for timestamptz,
          PRIMARY KEY (user_id, job_id)
        )
        """
    )
    op.execute("CREATE INDEX saved_jobs_gig ON jobs.saved_jobs (job_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS jobs.saved_jobs")
