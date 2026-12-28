"""Staff can hide a rating, and dismiss a fraud signal (redesign step 6.10).

``reviews.ratings.moderation``: NULL = nobody looked at it; 'kept' = staff decided it stays;
'comment_hidden' = the stars count, the words are hidden; 'hidden' = neither is shown or counted.
The rating itself is never changed or deleted, so a decision can be taken back.

``safety.signal_dismissals``: one row per (signal, person). The signals themselves are worked out
from other tables each time; one comes back when something new happens after the dismissal.

Revision ID: 0031_rating_moderation
Revises: 0030_goals_availability
Create Date: 2026-12-24
"""

from __future__ import annotations

from alembic import op

revision: str = "0031_rating_moderation"
down_revision: str | None = "0030_goals_availability"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE reviews.ratings
          ADD COLUMN moderation text
            CHECK (moderation IN ('kept', 'comment_hidden', 'hidden')),
          ADD COLUMN moderated_by uuid,
          ADD COLUMN moderated_at timestamptz,
          ADD CONSTRAINT ratings_moderation_whole
            CHECK ((moderation IS NULL) = (moderated_at IS NULL))
        """
    )
    op.execute(
        """
        CREATE TABLE safety.signal_dismissals (
          kind         text NOT NULL,
          user_id      uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          note         text NOT NULL CHECK (length(note) <= 300),
          dismissed_by uuid NOT NULL,
          dismissed_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (kind, user_id)
        )
        """
    )
    # The Boosts page counts the alerts sent for one gig.
    op.execute(
        "CREATE INDEX inbox_job_alerts ON notify.inbox ((data->>'job_id'), created_at) "
        "WHERE type = 'job_nearby'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS notify.inbox_job_alerts")
    op.execute("DROP TABLE IF EXISTS safety.signal_dismissals")
    op.execute(
        "ALTER TABLE reviews.ratings DROP COLUMN IF EXISTS moderation, "
        "DROP COLUMN IF EXISTS moderated_by, DROP COLUMN IF EXISTS moderated_at"
    )
