"""A6: staff can put a gig right without cancelling it.

* ``completed -> in_progress``: a gig marked as done by mistake goes back. ``reopened_at`` gives
  it a day before the sweep closes it again. ``in_progress -> expired``: nobody is left on it.
* ``jobs.hidden_at``: nobody new finds the gig while staff check it.
* ``client_no_show`` strikes: a worker came and the client did not. It belongs to the help case
  where staff decided it, not to an application, and counts once per gig.

Revision ID: 0043_gig_corrections
Revises: 0042_presence_hidden
"""

from __future__ import annotations

from alembic import op

revision: str = "0043_gig_corrections"
down_revision: str | None = "0042_presence_hidden"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def _transitions(extra: str) -> str:
    return f"""
        CREATE OR REPLACE FUNCTION jobs.enforce_job_transition() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.status = OLD.status THEN RETURN NEW; END IF;
          IF (OLD.status, NEW.status) IN (
               ('open','filled'), ('open','cancelled'), ('open','expired'), ('open','in_progress'),
               ('filled','open'), ('filled','in_progress'), ('filled','cancelled'),
               ('in_progress','completed'), ('in_progress','cancelled'){extra}) THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'illegal job transition % -> %', OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
        END $$
    """


def upgrade() -> None:
    op.execute(_transitions(", ('completed','in_progress'), ('in_progress','expired')"))
    op.execute("ALTER TABLE jobs.jobs ADD COLUMN hidden_at timestamptz")
    op.execute("ALTER TABLE jobs.jobs ADD COLUMN reopened_at timestamptz")

    op.execute("ALTER TABLE safety.strikes DROP CONSTRAINT strikes_kind_check")
    op.execute("ALTER TABLE safety.strikes ALTER COLUMN application_id DROP NOT NULL")
    op.execute(
        "ALTER TABLE safety.strikes ADD COLUMN dispute_id uuid "
        "REFERENCES safety.disputes(id) ON DELETE SET NULL"
    )
    op.execute(
        "ALTER TABLE safety.strikes ADD CONSTRAINT strikes_kind_check CHECK ("
        "(kind = 'no_show' AND application_id IS NOT NULL) "
        "OR (kind = 'client_no_show' AND application_id IS NULL))"
    )
    op.execute(
        "CREATE UNIQUE INDEX strikes_client_once ON safety.strikes (job_id) "
        "WHERE kind = 'client_no_show'"
    )
    op.execute("CREATE INDEX strikes_dispute ON safety.strikes (dispute_id)")


def downgrade() -> None:
    # The old table has no place for these; what staff decided stays in ops.audit_log.
    op.execute("DELETE FROM safety.strikes WHERE kind = 'client_no_show'")
    op.execute("DROP INDEX safety.strikes_client_once")
    op.execute("ALTER TABLE safety.strikes DROP CONSTRAINT strikes_kind_check")
    op.execute("ALTER TABLE safety.strikes DROP COLUMN dispute_id")  # takes its index along
    op.execute("ALTER TABLE safety.strikes ALTER COLUMN application_id SET NOT NULL")
    op.execute(
        "ALTER TABLE safety.strikes ADD CONSTRAINT strikes_kind_check CHECK (kind = 'no_show')"
    )
    op.execute("ALTER TABLE jobs.jobs DROP COLUMN reopened_at")
    op.execute("ALTER TABLE jobs.jobs DROP COLUMN hidden_at")
    op.execute(_transitions(""))
