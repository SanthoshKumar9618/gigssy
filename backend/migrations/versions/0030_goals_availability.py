"""A worker's monthly goal, and when they can work (redesign step 6.9).

``notify.availability`` sits next to the alert preferences because the alerts use it. ``week`` is a
21-bit mask (Monday morning = bit 0 ... Sunday evening = bit 20); 0 = any time, like everybody
before this migration. ``free_on`` is a date, so "available today" ends by itself at midnight.

Revision ID: 0030_goals_availability
Revises: 0029_gig_invites
Create Date: 2026-12-24
"""

from __future__ import annotations

from alembic import op

revision: str = "0030_goals_availability"
down_revision: str | None = "0029_gig_invites"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE jobs.goals (
          user_id       uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
          monthly_paise integer NOT NULL CHECK (monthly_paise BETWEEN 10000 AND 100000000),
          updated_at    timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        """
        CREATE TABLE notify.availability (
          user_id     uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
          week        integer NOT NULL DEFAULT 0 CHECK (week BETWEEN 0 AND 2097151),
          free_on     date,
          paused_from date,
          paused_to   date,
          updated_at  timestamptz NOT NULL DEFAULT now(),
          CHECK ((paused_from IS NULL) = (paused_to IS NULL)),
          CHECK (paused_to >= paused_from)
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS notify.availability")
    op.execute("DROP TABLE IF EXISTS jobs.goals")
