"""Changes of an account's phone or email (step A4, 31 Dec 2026).

One row per change: made by the person, or asked for by one admin and decided by another. The old
and new contact are encrypted like everywhere else; rows go after 180 days (workers/retention.py)
or when the account is erased.

Revision ID: 0040_contact_changes
Revises: 0039_legal_holds
"""

from __future__ import annotations

from alembic import op

revision: str = "0040_contact_changes"
down_revision: str | None = "0039_legal_holds"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE identity.contact_changes (
          id            uuid PRIMARY KEY,
          user_id       uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          kind          text NOT NULL CHECK (kind IN ('phone', 'email', 'phone_removed')),
          source        text NOT NULL CHECK (source IN ('self', 'staff', 'proved')),
          status        text NOT NULL CHECK (status IN ('requested', 'applied', 'rejected')),
          old_enc       bytea,
          new_enc       bytea,
          reason        text,
          requested_by  uuid REFERENCES identity.users(id),
          requested_at  timestamptz NOT NULL,
          decided_by    uuid REFERENCES identity.users(id),
          decided_at    timestamptz,
          decision_note text,
          CONSTRAINT contact_changes_new CHECK ((new_enc IS NULL) = (kind = 'phone_removed')),
          CONSTRAINT contact_changes_open CHECK ((status = 'requested') = (decided_at IS NULL)),
          CONSTRAINT contact_changes_two_admins CHECK (
            source <> 'staff'
            OR (requested_by IS NOT NULL AND reason IS NOT NULL
                AND requested_by <> user_id AND decided_by IS DISTINCT FROM user_id
                AND (status = 'requested' OR decided_by IS NOT NULL)
                AND (status <> 'applied' OR decided_by <> requested_by)))
        )
        """
    )
    op.execute(
        "CREATE INDEX contact_changes_user ON identity.contact_changes (user_id, requested_at DESC)"
    )
    op.execute(
        "CREATE INDEX contact_changes_newest ON identity.contact_changes (requested_at DESC, id)"
    )
    op.execute(
        "CREATE UNIQUE INDEX contact_changes_one_open ON identity.contact_changes (user_id, kind) "
        "WHERE status = 'requested'"
    )


def downgrade() -> None:
    op.execute("DROP TABLE identity.contact_changes")
