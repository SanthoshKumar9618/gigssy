"""Phase 4a: automatic suspensions (BR-20: three reports in 24 h hide a profile).

* ``source``: 'staff' suspensions are created by an admin (``created_by`` set, audited);
  'auto' ones by the BR-20 rule (``created_by`` NULL) and wait for an admin to review them.
* ``lifted_by``: who lifted a suspension early (NULL when it simply ran out).
* ``suspensions_one_active_auto``: the rule can fire again on every new report; this index
  keeps at most one active automatic hide per user.

Revision ID: 0008_suspensions_auto_source
Revises: 0007_chat_presence_and_dedupe
Create Date: 2026-12-01
"""

from __future__ import annotations

from alembic import op

revision: str = "0008_suspensions_auto_source"
down_revision: str | None = "0007_chat_presence_and_dedupe"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE safety.suspensions "
        "ADD COLUMN source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','auto')), "
        "ADD COLUMN lifted_by uuid REFERENCES identity.users(id), "
        "ALTER COLUMN created_by DROP NOT NULL"
    )
    op.execute(
        "ALTER TABLE safety.suspensions ADD CONSTRAINT suspensions_creator_matches_source "
        "CHECK ((source = 'staff') = (created_by IS NOT NULL))"
    )
    op.execute(
        "CREATE UNIQUE INDEX suspensions_one_active_auto ON safety.suspensions (user_id) "
        "WHERE source = 'auto' AND lifted_at IS NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS safety.suspensions_one_active_auto")
    op.execute(
        "ALTER TABLE safety.suspensions DROP CONSTRAINT IF EXISTS "
        "suspensions_creator_matches_source"
    )
    # Auto suspensions have no creator and block the downgrade on purpose (history is kept).
    op.execute(
        "ALTER TABLE safety.suspensions ALTER COLUMN created_by SET NOT NULL, "
        "DROP COLUMN lifted_by, DROP COLUMN source"
    )
