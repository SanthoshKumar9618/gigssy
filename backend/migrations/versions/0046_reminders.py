"""Reminders people write themselves in the calendar (2 Jan 2027).

``remind_at`` is ``at`` minus the chosen minutes, stored so the worker can look it up by an index.
Only the owner sees them; erased with the account.

Revision ID: 0046_reminders
Revises: 0045_staff_notes
"""

from __future__ import annotations

from alembic import op

revision: str = "0046_reminders"
down_revision: str | None = "0045_staff_notes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE notify.reminders (
          id              uuid PRIMARY KEY,
          user_id         uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          body            text NOT NULL CHECK (length(body) BETWEEN 1 AND 120),
          at              timestamptz NOT NULL,
          minutes_before  integer NOT NULL CHECK (minutes_before IN (0, 60, 1440)),
          remind_at       timestamptz NOT NULL,
          sent_at         timestamptz,
          created_at      timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT reminders_remind_at
            CHECK (remind_at = at - minutes_before * interval '1 minute')
        )
        """
    )
    op.execute("CREATE INDEX reminders_mine ON notify.reminders (user_id, at, id)")
    op.execute("CREATE INDEX reminders_due ON notify.reminders (remind_at) WHERE sent_at IS NULL")


def downgrade() -> None:
    op.execute("DROP TABLE notify.reminders")
