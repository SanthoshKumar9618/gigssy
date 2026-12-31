"""Help cases that aren't about a gig: an appeal, the ID check, a payment, the account, the app
(step A2, 31 Dec 2026).

A gig case has a gig and says whether its client or a worker opened it; the new kinds have
neither. One running case per person and kind, as it is per person and gig for the others.

Revision ID: 0038_cases_without_a_gig
Revises: 0037_list_indexes
"""

from __future__ import annotations

from alembic import op

revision: str = "0038_cases_without_a_gig"
down_revision: str | None = "0037_list_indexes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

_GIG = "'unlock_refund','not_paid','no_show','gig_different','other'"
_ACCOUNT = "'appeal','id_check','payment','account','app'"


def upgrade() -> None:
    op.execute(
        f"""
        ALTER TABLE safety.disputes
          ALTER COLUMN job_id DROP NOT NULL,
          ALTER COLUMN opened_as DROP NOT NULL,
          DROP CONSTRAINT disputes_kind_check,
          ADD CONSTRAINT disputes_kind_check CHECK (kind IN ({_GIG},{_ACCOUNT})),
          ADD CONSTRAINT disputes_gig_or_account CHECK (
            (job_id IS NOT NULL) = (kind IN ({_GIG}))
            AND (opened_as IS NOT NULL) = (job_id IS NOT NULL)
            AND (job_id IS NOT NULL OR against_id IS NULL))
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX disputes_one_running_account ON safety.disputes (opened_by, kind) "
        "WHERE job_id IS NULL AND status <> 'resolved'"
    )


def downgrade() -> None:
    """Refuses while such cases exist: the older table can't hold them, and deleting what people
    wrote to us isn't a migration's decision."""
    op.execute(
        """
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM safety.disputes WHERE job_id IS NULL) THEN
            RAISE EXCEPTION 'cases without a gig exist; decide what happens to them first';
          END IF;
        END $$
        """
    )
    op.execute("DROP INDEX safety.disputes_one_running_account")
    op.execute(
        f"""
        ALTER TABLE safety.disputes
          DROP CONSTRAINT disputes_gig_or_account,
          DROP CONSTRAINT disputes_kind_check,
          ADD CONSTRAINT disputes_kind_check CHECK (kind IN ({_GIG})),
          ALTER COLUMN opened_as SET NOT NULL,
          ALTER COLUMN job_id SET NOT NULL
        """
    )
