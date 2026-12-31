"""Staff notes on a person, and who has taken a waiting item (step A10, 31 Dec 2026).

* ``identity.staff_notes``: only added to, never changed; erased with the account.
* ``ops.queue_owners``: one owner per waiting item (a KYC check, a report, ...). Disputes have
  their own ``assigned_to`` since A2 and are not in here.

Revision ID: 0045_staff_notes
Revises: 0044_announcements
"""

from __future__ import annotations

from alembic import op

revision: str = "0045_staff_notes"
down_revision: str | None = "0044_announcements"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE identity.staff_notes (
          id          uuid PRIMARY KEY,
          user_id     uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          author_id   uuid NOT NULL REFERENCES identity.users(id),
          body        text NOT NULL CHECK (length(body) BETWEEN 3 AND 1000),
          created_at  timestamptz NOT NULL,
          CONSTRAINT staff_notes_not_own CHECK (author_id <> user_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX staff_notes_user ON identity.staff_notes (user_id, created_at DESC, id)"
    )
    op.execute(
        """
        CREATE TABLE ops.queue_owners (
          queue     text NOT NULL CHECK (queue IN
                      ('kyc', 'report', 'refund', 'refund_failed', 'contact', 'announcement')),
          item_id   uuid NOT NULL,
          owner_id  uuid NOT NULL REFERENCES identity.users(id),
          taken_at  timestamptz NOT NULL,
          PRIMARY KEY (queue, item_id)
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE ops.queue_owners")
    op.execute("DROP TABLE identity.staff_notes")
