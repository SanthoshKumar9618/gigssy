"""Worker heartbeat (S3, 18 Dec 2026): admins see whether the worker is running.

``ops.worker_heartbeats``: one row per worker process. ``beat_at`` moves every 30 s while
its loop runs; ``stopped_at`` is set on a clean stop. Rows quiet for 7 days are deleted.

Revision ID: 0020_worker_heartbeats
Revises: 0019_all_india_cities
Create Date: 2026-12-18
"""

from __future__ import annotations

from alembic import op

revision: str = "0020_worker_heartbeats"
down_revision: str | None = "0019_all_india_cities"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE ops.worker_heartbeats (
            worker_id  text PRIMARY KEY,
            started_at timestamptz NOT NULL DEFAULT now(),
            beat_at    timestamptz NOT NULL DEFAULT now(),
            stopped_at timestamptz
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS ops.worker_heartbeats")
