"""Gig drafts (redesign step 6.4): a half-filled "Post a gig" form, kept for 30 days.

* One row per draft. The whole form is one encrypted value (``form_enc``): it can hold the
  street address, and nothing on the server searches inside a draft.
* The id comes from the phone, so saving again (or a retry after a lost answer) replaces the
  same draft and never adds a second one.
* ``job_drafts_old`` serves the daily clean-up, which deletes drafts not saved for 30 days.

Drafts are not rows in ``jobs.jobs``: that table's rules (a title, a place, an end after the
start) are for real gigs, and a draft may break all of them.

Revision ID: 0025_job_drafts
Revises: 0024_disputes
Create Date: 2026-12-23
"""

from __future__ import annotations

from alembic import op

revision: str = "0025_job_drafts"
down_revision: str | None = "0024_disputes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE jobs.job_drafts (
          id         uuid PRIMARY KEY,
          client_id  uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          step       smallint NOT NULL CHECK (step BETWEEN 1 AND 3),
          form_enc   bytea NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX job_drafts_mine ON jobs.job_drafts (client_id, updated_at DESC)")
    op.execute("CREATE INDEX job_drafts_old ON jobs.job_drafts (updated_at)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS jobs.job_drafts")
