"""Announcements to many people (step A9, 31 Dec 2026): written by one admin, approved by another.

The worker sends them in batches and remembers the last person (``sent_to``), so a restart goes on
where it stopped and nobody gets one twice. No personal data in here: the text is for everyone.

Revision ID: 0044_announcements
Revises: 0043_gig_corrections
"""

from __future__ import annotations

from alembic import op

revision: str = "0044_announcements"
down_revision: str | None = "0043_gig_corrections"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE notify.announcements (
          id            uuid PRIMARY KEY,
          title         text NOT NULL CHECK (length(title) BETWEEN 3 AND 80),
          body          text NOT NULL CHECK (length(body) BETWEEN 10 AND 600),
          city_code     text,
          role          text CHECK (role IN ('freelancer', 'client')),
          push          boolean NOT NULL,
          status        text NOT NULL
                        CHECK (status IN ('requested', 'sending', 'sent', 'rejected', 'stopped')),
          requested_by  uuid NOT NULL REFERENCES identity.users(id),
          requested_at  timestamptz NOT NULL,
          decided_by    uuid REFERENCES identity.users(id),
          decided_at    timestamptz,
          sent_to       uuid,
          people        integer NOT NULL DEFAULT 0,
          finished_at   timestamptz,
          CONSTRAINT announcements_decided CHECK ((status = 'requested') = (decided_at IS NULL)),
          CONSTRAINT announcements_two_admins CHECK (
            status IN ('requested', 'rejected') OR decided_by <> requested_by)
        )
        """
    )
    op.execute("CREATE INDEX announcements_newest ON notify.announcements (requested_at DESC, id)")
    op.execute(
        "CREATE INDEX announcements_sending ON notify.announcements (decided_at) "
        "WHERE status = 'sending'"
    )


def downgrade() -> None:
    op.execute("DROP TABLE notify.announcements")
