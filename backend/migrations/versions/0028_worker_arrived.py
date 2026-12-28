"""When the worker said "I've arrived" (redesign step 6.7).

A time only: no position is asked for or stored. The client is told, and staff see it next to a
no-show report. It is what the worker said, so no rule reads it as proof.

Revision ID: 0028_worker_arrived
Revises: 0027_pay_received
Create Date: 2026-12-24
"""

from __future__ import annotations

from alembic import op

revision: str = "0028_worker_arrived"
down_revision: str | None = "0027_pay_received"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE jobs.applications ADD COLUMN arrived_at timestamptz, "
        "ADD CONSTRAINT applications_arrive_after_unlock "
        "CHECK (arrived_at IS NULL OR status NOT IN ('pending', 'accepted', 'declined'))"
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE jobs.applications DROP CONSTRAINT applications_arrive_after_unlock, "
        "DROP COLUMN arrived_at"
    )
