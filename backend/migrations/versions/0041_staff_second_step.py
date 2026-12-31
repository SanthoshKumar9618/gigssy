"""The second sign-in step for staff (step A5, 31 Dec 2026).

``staff_second_step``: the authenticator key of a member of staff, encrypted. ``pending_enc`` is a
new key that hasn't been proved with a code yet; the old one works until then. ``last_step`` is the
30-second window of the last code used, so a code works once. ``staff_recovery_codes`` holds keyed
hashes only. ``sessions.second_step_at`` says when a session passed the step; a refresh copies it.

Revision ID: 0041_staff_second_step
Revises: 0040_contact_changes
"""

from __future__ import annotations

from alembic import op

revision: str = "0041_staff_second_step"
down_revision: str | None = "0040_contact_changes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE identity.staff_second_step (
          user_id         uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
          key_enc         bytea,
          set_up_at       timestamptz,
          pending_enc     bytea,
          last_step       bigint NOT NULL DEFAULT 0,
          failed_attempts smallint NOT NULL DEFAULT 0,
          locked_until    timestamptz,
          CONSTRAINT staff_second_step_set_up CHECK ((key_enc IS NULL) = (set_up_at IS NULL))
        )
        """
    )
    op.execute(
        """
        CREATE TABLE identity.staff_recovery_codes (
          user_id   uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          code_hash bytea NOT NULL,
          used_at   timestamptz,
          PRIMARY KEY (user_id, code_hash)
        )
        """
    )
    op.execute("ALTER TABLE identity.sessions ADD COLUMN second_step_at timestamptz")


def downgrade() -> None:
    op.execute("ALTER TABLE identity.sessions DROP COLUMN second_step_at")
    op.execute("DROP TABLE identity.staff_recovery_codes")
    op.execute("DROP TABLE identity.staff_second_step")
