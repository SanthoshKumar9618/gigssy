"""Phase 4b: no-show strikes and apply bans (BR-15: two no-shows in 30 days -> 7-day apply
ban; three -> review).

* ``safety.strikes``: one row per no-show, UNIQUE per application (the NoShowRecorded handler
  may run twice). Safety keeps its own record instead of reading Jobs' tables.
* ``safety.apply_bans``: narrower than a suspension. The freelancer can still log in, chat and
  finish current gigs; only NEW applications are refused until ``until``.

Revision ID: 0009_strikes_and_apply_bans
Revises: 0008_suspensions_auto_source
Create Date: 2026-12-01
"""

from __future__ import annotations

from alembic import op

revision: str = "0009_strikes_and_apply_bans"
down_revision: str | None = "0008_suspensions_auto_source"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE safety.strikes (
          id             uuid PRIMARY KEY,
          user_id        uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          kind           text NOT NULL CHECK (kind IN ('no_show')),
          job_id         uuid NOT NULL,
          application_id uuid NOT NULL UNIQUE,
          created_at     timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX strikes_recent ON safety.strikes (user_id, created_at DESC)")
    op.execute(
        """
        CREATE TABLE safety.apply_bans (
          id         uuid PRIMARY KEY,
          user_id    uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          reason     text NOT NULL,
          until      timestamptz NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now(),
          lifted_at  timestamptz,
          lifted_by  uuid REFERENCES identity.users(id)
        )
        """
    )
    op.execute(
        "CREATE INDEX apply_bans_active ON safety.apply_bans (user_id, until) "
        "WHERE lifted_at IS NULL"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS safety.apply_bans")
    op.execute("DROP TABLE IF EXISTS safety.strikes")
