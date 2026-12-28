"""Invite people you rated 5 stars before a gig goes public (redesign step 6.8).

``public_from``: until then only the client and the invited people can find the gig. NULL = it
was public from the start, like every gig before this migration. ``announced``: whether the
"new gig near you" alert went out; the worker sends it once ``public_from`` has passed.

Revision ID: 0029_gig_invites
Revises: 0028_worker_arrived
Create Date: 2026-12-24
"""

from __future__ import annotations

from alembic import op

revision: str = "0029_gig_invites"
down_revision: str | None = "0028_worker_arrived"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE jobs.jobs ADD COLUMN public_from timestamptz, "
        "ADD COLUMN announced boolean NOT NULL DEFAULT true"
    )
    op.execute("CREATE INDEX jobs_to_announce ON jobs.jobs (public_from) WHERE NOT announced")
    op.execute(
        """
        CREATE TABLE jobs.invites (
          job_id     uuid NOT NULL REFERENCES jobs.jobs(id) ON DELETE CASCADE,
          worker_id  uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (job_id, worker_id)
        )
        """
    )
    op.execute("CREATE INDEX invites_worker ON jobs.invites (worker_id)")


def downgrade() -> None:
    # Gigs still waiting become public at once; their alert is lost.
    op.execute("DROP TABLE IF EXISTS jobs.invites")
    op.execute("ALTER TABLE jobs.jobs DROP COLUMN announced, DROP COLUMN public_from")
