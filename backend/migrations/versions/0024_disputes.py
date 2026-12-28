"""Help and disputes (redesign step 6.2): a person opens a case about a gig, staff answer it.

* ``safety.disputes``: one row per case. ``case_no`` is the short number people and staff quote.
  ``waiting_since`` is when the oldest unanswered message arrived (the "reply due" clock); it is
  set exactly while the case waits for staff (``status = 'open'``).
* ``disputes_one_running``: at most one unresolved case per person per gig, so a double tap or
  two phones can't open the same case twice.
* ``safety.dispute_messages``: what was written, by the person or by staff. The id comes from
  the sender, so a retry after a lost answer can't post the same message twice.

``job_id`` has no foreign key, like ``safety.reports``: Safety never depends on Jobs' tables.

Revision ID: 0024_disputes
Revises: 0023_retention_indexes
Create Date: 2026-12-23
"""

from __future__ import annotations

from alembic import op

revision: str = "0024_disputes"
down_revision: str | None = "0023_retention_indexes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE safety.disputes (
          id            uuid PRIMARY KEY,
          case_no       bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
          opened_by     uuid NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
          opened_as     text NOT NULL CHECK (opened_as IN ('client','worker')),
          against_id    uuid REFERENCES identity.users(id) ON DELETE SET NULL,
          job_id        uuid NOT NULL,
          kind          text NOT NULL CHECK (kind IN
                          ('unlock_refund','not_paid','no_show','gig_different','other')),
          status        text NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open','waiting','resolved')),
          outcome       text CHECK (outcome IN ('upheld','rejected')),
          assigned_to   uuid REFERENCES identity.users(id),
          staff_replied boolean NOT NULL DEFAULT false,
          waiting_since timestamptz,
          decided_by    uuid REFERENCES identity.users(id),
          decided_at    timestamptz,
          created_at    timestamptz NOT NULL DEFAULT now(),
          updated_at    timestamptz NOT NULL DEFAULT now(),
          CONSTRAINT disputes_not_self CHECK (against_id IS DISTINCT FROM opened_by),
          CONSTRAINT disputes_waiting CHECK ((status = 'open') = (waiting_since IS NOT NULL)),
          CONSTRAINT disputes_decided CHECK (
            (status = 'resolved') = (outcome IS NOT NULL)
            AND (status = 'resolved') = (decided_by IS NOT NULL)
            AND (status = 'resolved') = (decided_at IS NOT NULL))
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX disputes_one_running ON safety.disputes (opened_by, job_id) "
        "WHERE status <> 'resolved'"
    )
    op.execute("CREATE INDEX disputes_mine ON safety.disputes (opened_by, created_at DESC)")
    op.execute(
        "CREATE INDEX disputes_about ON safety.disputes (against_id) WHERE against_id IS NOT NULL"
    )
    op.execute("CREATE INDEX disputes_queue ON safety.disputes (status, waiting_since)")
    op.execute(
        """
        CREATE TABLE safety.dispute_messages (
          id         uuid PRIMARY KEY,
          dispute_id uuid NOT NULL REFERENCES safety.disputes(id) ON DELETE CASCADE,
          author     text NOT NULL CHECK (author IN ('user','staff')),
          author_id  uuid REFERENCES identity.users(id) ON DELETE SET NULL,
          body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
          created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX dispute_messages_case ON safety.dispute_messages (dispute_id, created_at)"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS safety.dispute_messages")
    op.execute("DROP TABLE IF EXISTS safety.disputes")
