"""A refunded plan payment takes its unused days back (owner, 24 Dec 2026).

``plan_grants.refunded_at``: set when the money of that order went back in full. The row stays
as history; its days no longer count.

Revision ID: 0033_plan_refunds
Revises: 0032_plan_options
"""

from __future__ import annotations

from alembic import op

revision: str = "0033_plan_refunds"
down_revision: str | None = "0032_plan_options"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE payments.plan_grants ADD COLUMN refunded_at timestamptz")


def downgrade() -> None:
    op.execute("ALTER TABLE payments.plan_grants DROP COLUMN refunded_at")
