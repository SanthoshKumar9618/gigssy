"""Outbox claims and retries (S4, 18 Dec 2026).

The relay used to hold one transaction open over a whole batch while handlers sent pushes;
a slow alert hit Postgres' 10 s idle limit, the batch rolled back and was sent again. Now a
worker *claims* an event in a short transaction (``claimed_until``), runs the handlers with no
transaction open, then marks it done, or sets ``available_at`` for a retry after a growing
wait (``last_error`` says why). Only the oldest open event of each aggregate is claimed, so
the events of one job or order still run in order.

Revision ID: 0022_outbox_claims_retries
Revises: 0021_hosted_kyc
Create Date: 2026-12-18
"""

from __future__ import annotations

from alembic import op

revision: str = "0022_outbox_claims_retries"
down_revision: str | None = "0021_hosted_kyc"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE ops.outbox
            ADD COLUMN claimed_until timestamptz,
            ADD COLUMN available_at  timestamptz,
            ADD COLUMN last_error    text
        """
    )
    # The oldest open event per aggregate (the claim query); small, only open rows.
    op.execute(
        "CREATE INDEX outbox_open_by_aggregate ON ops.outbox (aggregate_id, seq) "
        "WHERE published_at IS NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ops.outbox_open_by_aggregate")
    op.execute(
        "ALTER TABLE ops.outbox DROP COLUMN IF EXISTS last_error, "
        "DROP COLUMN IF EXISTS available_at, DROP COLUMN IF EXISTS claimed_until"
    )
