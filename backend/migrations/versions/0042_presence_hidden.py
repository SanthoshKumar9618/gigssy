"""The switch "Show when I'm online" (31 Dec 2026).

``chat.presence`` already knows when each person last had the app open. Now other people see it,
so a person can switch that off. The switch sits in the same row: it goes away with it when the
account is erased. Default: shown.

Revision ID: 0042_presence_hidden
Revises: 0041_staff_second_step
"""

from __future__ import annotations

from alembic import op

revision: str = "0042_presence_hidden"
down_revision: str | None = "0041_staff_second_step"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE chat.presence ADD COLUMN hidden boolean NOT NULL DEFAULT false")


def downgrade() -> None:
    op.execute("ALTER TABLE chat.presence DROP COLUMN hidden")
