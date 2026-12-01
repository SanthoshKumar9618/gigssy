"""Phase 4d: DPDP account deletion saga (doc 4 "Account deletion", doc 8 "per-module
completion flags; admin report of stuck requests").

* ``erase_after``: request time + 7 days (the undo window).
* ``steps``: one flag per module that has erased its part, e.g. {"chat": "2026-12-08T..."};
  the request is 'completed' when every module has reported.
* status 'cancelled': the user undid the request inside the window.
* One open request per user.

Revision ID: 0010_deletion_saga
Revises: 0009_strikes_and_apply_bans
Create Date: 2026-12-01
"""

from __future__ import annotations

from alembic import op

revision: str = "0010_deletion_saga"
down_revision: str | None = "0009_strikes_and_apply_bans"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE identity.deletion_requests DROP CONSTRAINT deletion_requests_status_check"
    )
    op.execute(
        "ALTER TABLE identity.deletion_requests ADD CONSTRAINT deletion_requests_status_check "
        "CHECK (status IN ('requested','in_progress','completed','rejected','cancelled'))"
    )
    op.execute(
        "ALTER TABLE identity.deletion_requests "
        "ADD COLUMN erase_after timestamptz NOT NULL DEFAULT (now() + interval '7 days'), "
        "ADD COLUMN steps jsonb NOT NULL DEFAULT '{}'::jsonb, "
        "ADD COLUMN started_at timestamptz"
    )
    op.execute(
        "CREATE UNIQUE INDEX deletion_one_open ON identity.deletion_requests (user_id) "
        "WHERE status IN ('requested','in_progress')"
    )
    op.execute(
        "CREATE INDEX deletion_due ON identity.deletion_requests (erase_after) "
        "WHERE status = 'requested'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS identity.deletion_due")
    op.execute("DROP INDEX IF EXISTS identity.deletion_one_open")
    op.execute(
        "ALTER TABLE identity.deletion_requests "
        "DROP COLUMN started_at, DROP COLUMN steps, DROP COLUMN erase_after"
    )
    op.execute(
        "UPDATE identity.deletion_requests SET status = 'rejected' WHERE status = 'cancelled'"
    )
    op.execute(
        "ALTER TABLE identity.deletion_requests DROP CONSTRAINT deletion_requests_status_check"
    )
    op.execute(
        "ALTER TABLE identity.deletion_requests ADD CONSTRAINT deletion_requests_status_check "
        "CHECK (status IN ('requested','in_progress','completed','rejected'))"
    )
