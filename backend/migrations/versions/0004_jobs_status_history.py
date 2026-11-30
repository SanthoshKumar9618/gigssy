"""Phase 2d: job status history for the admin console (doc 10: "Jobs list and detail
(status history, applicants)").

A trigger writes one row per status change, so the history is complete whoever changes the
row: the API, the expiry sweep, or someone running SQL by hand. The outbox can't be used for
this: published rows are purged after 7 days.

Revision ID: 0004_jobs_status_history
Revises: 0003_jobs_due_expiry_index
Create Date: 2026-11-30
"""

from __future__ import annotations

from alembic import op

revision: str = "0004_jobs_status_history"
down_revision: str | None = "0003_jobs_due_expiry_index"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE jobs.status_history (
          id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          job_id      uuid NOT NULL REFERENCES jobs.jobs(id) ON DELETE CASCADE,
          from_status text,                   -- NULL = created (or backfilled, unknown)
          to_status   text NOT NULL,
          changed_at  timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX status_history_job ON jobs.status_history (job_id, id)")
    op.execute(
        """
        CREATE FUNCTION jobs.record_status_history() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'INSERT' THEN
            INSERT INTO jobs.status_history (job_id, from_status, to_status)
            VALUES (NEW.id, NULL, NEW.status);
          ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
            INSERT INTO jobs.status_history (job_id, from_status, to_status)
            VALUES (NEW.id, OLD.status, NEW.status);
          END IF;
          RETURN NULL;  -- AFTER trigger: return value is ignored
        END $$
        """
    )
    op.execute(
        "CREATE TRIGGER jobs_status_history AFTER INSERT OR UPDATE OF status ON jobs.jobs "
        "FOR EACH ROW EXECUTE FUNCTION jobs.record_status_history()"
    )
    # Backfill jobs that existed before the trigger: their creation, and (if they moved on)
    # the current status, with from_status NULL because the real path is unknown.
    op.execute(
        "INSERT INTO jobs.status_history (job_id, from_status, to_status, changed_at) "
        "SELECT id, NULL, 'open', created_at FROM jobs.jobs"
    )
    op.execute(
        "INSERT INTO jobs.status_history (job_id, from_status, to_status, changed_at) "
        "SELECT id, NULL, status, updated_at FROM jobs.jobs WHERE status <> 'open'"
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS jobs_status_history ON jobs.jobs")
    op.execute("DROP FUNCTION IF EXISTS jobs.record_status_history()")
    op.execute("DROP TABLE IF EXISTS jobs.status_history")
