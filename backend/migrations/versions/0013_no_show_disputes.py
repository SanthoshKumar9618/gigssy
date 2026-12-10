"""No-show disputes (F4.7): staff can void a no-show strike.

A strike is never deleted: the row stays, with who voided it, when and why. A voided strike
no longer counts towards BR-15 (2 in 30 days = 7-day apply ban). Keeping the row also keeps
``application_id`` UNIQUE, so a redelivered ``NoShowRecorded`` event can't add it back.

Revision ID: 0013_no_show_disputes
Revises: 0012_password_login
Create Date: 2026-12-09
"""

from __future__ import annotations

from alembic import op

revision: str = "0013_no_show_disputes"
down_revision: str | None = "0012_password_login"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE safety.strikes
          ADD COLUMN voided_at timestamptz,
          ADD COLUMN voided_by uuid REFERENCES identity.users(id),
          ADD COLUMN void_note text,
          ADD CONSTRAINT strikes_void_complete
            CHECK ((voided_at IS NULL) = (voided_by IS NULL)
                   AND (voided_at IS NULL) = (void_note IS NULL))
        """
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE safety.strikes DROP CONSTRAINT IF EXISTS strikes_void_complete, "
        "DROP COLUMN IF EXISTS void_note, DROP COLUMN IF EXISTS voided_by, "
        "DROP COLUMN IF EXISTS voided_at"
    )
