"""Legal holds: staff can keep an account from being erased for a while (step A3, 31 Dec 2026).

A person can delete their account right after harassing or cheating someone. A hold has a
reason and always an end; another admin can release it earlier. Open reports and cases hold
the erasure by themselves (worked out when it is due, not stored here).

Revision ID: 0039_legal_holds
Revises: 0038_cases_without_a_gig
"""

from __future__ import annotations

from alembic import op

revision: str = "0039_legal_holds"
down_revision: str | None = "0038_cases_without_a_gig"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE identity.legal_holds (
          id           uuid PRIMARY KEY,
          user_id      uuid NOT NULL REFERENCES identity.users(id),
          reason       text NOT NULL,
          placed_by    uuid NOT NULL REFERENCES identity.users(id),
          placed_at    timestamptz NOT NULL,
          until        timestamptz NOT NULL,
          released_by  uuid REFERENCES identity.users(id),
          released_at  timestamptz,
          release_note text,
          CONSTRAINT legal_holds_ends CHECK (until > placed_at),
          CONSTRAINT legal_holds_not_self CHECK (placed_by <> user_id),
          CONSTRAINT legal_holds_second_admin CHECK (released_by <> placed_by),
          CONSTRAINT legal_holds_released CHECK (
            (released_at IS NULL) = (released_by IS NULL)
            AND (released_at IS NULL) = (release_note IS NULL))
        )
        """
    )
    op.execute("CREATE INDEX legal_holds_user ON identity.legal_holds (user_id, placed_at DESC)")


def downgrade() -> None:
    op.execute("DROP TABLE identity.legal_holds")
