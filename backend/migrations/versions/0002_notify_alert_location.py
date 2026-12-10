"""Phase 2b Notifications: where a freelancer wants job alerts, and which inbox rows were pushed.

* ``notify.preferences.alert_location``: the point the "jobs near me" fan-out measures from.
  The app sets it from the device (doc 1: geocode on the device). Notifications owns it, so
  Jobs and Identity stay unaware of it. GiST index = the same trick as the jobs feed.
* ``notify.inbox.pushed_at``: set when a push was actually sent. The BR-19 daily cap counts
  pushes, not inbox rows (the inbox is the source of truth and is never capped).

Revision ID: 0002_notify_alert_location
Revises: 0001_initial_schema
Create Date: 2026-11-30
"""

from __future__ import annotations

from alembic import op

revision: str = "0002_notify_alert_location"
down_revision: str | None = "0001_initial_schema"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE notify.preferences ADD COLUMN alert_location geography(Point, 4326)")
    op.execute(
        "CREATE INDEX preferences_alert_geo ON notify.preferences USING gist (alert_location) "
        "WHERE alert_location IS NOT NULL"
    )
    op.execute("ALTER TABLE notify.inbox ADD COLUMN pushed_at timestamptz")
    op.execute(
        "CREATE INDEX inbox_job_pushes ON notify.inbox (user_id, pushed_at) "
        "WHERE type = 'job_nearby' AND pushed_at IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS notify.inbox_job_pushes")
    op.execute("ALTER TABLE notify.inbox DROP COLUMN IF EXISTS pushed_at")
    op.execute("DROP INDEX IF EXISTS notify.preferences_alert_geo")
    op.execute("ALTER TABLE notify.preferences DROP COLUMN IF EXISTS alert_location")
