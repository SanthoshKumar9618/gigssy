"""Indexes for the newest-first lists and the console's slow reads (31 Dec 2026).

Measured on a copy with 41,000 people, 60,000 gigs and 409,000 notifications: these lists read
and sorted the whole table to show 50 rows. Each index is in the order its list is shown in,
so Postgres reads 50 entries and stops. No column changes.

Revision ID: 0037_list_indexes
Revises: 0036_completed_filled_slots
"""

from __future__ import annotations

from alembic import op

revision: str = "0037_list_indexes"
down_revision: str | None = "0036_completed_filled_slots"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

INDEXES = {
    "identity.users_newest": "identity.users (created_at DESC, id)",
    # "Last active" on the staff page: revoked sessions count too, so sessions_user can't help.
    "identity.sessions_user_recent": "identity.sessions (user_id, created_at DESC)",
    "jobs.jobs_newest": "jobs.jobs (created_at DESC, id DESC)",
    "payments.orders_newest": "payments.orders (created_at DESC, id DESC)",
    "payments.webhooks_newest": "payments.webhook_events (received_at DESC, id DESC)",
    "trust.kyc_decided": "trust.kyc_submissions (status, decided_at DESC NULLS LAST, id)",
    "reviews.ratings_newest": "reviews.ratings (COALESCE(moderated_at, created_at) DESC, id)",
    "reviews.ratings_rater": "reviews.ratings (rater_id)",
    # The live numbers (today, last 30 days): asked every minute by every open console.
    "jobs.applications_newest": "jobs.applications (created_at)",
    "jobs.applications_unlocked": "jobs.applications (unlocked_at) WHERE unlocked_at IS NOT NULL",
    "payments.orders_paid": "payments.orders (paid_at) WHERE paid_at IS NOT NULL",
    # System health: when the last push went out.
    "notify.inbox_last_push": "notify.inbox (pushed_at) WHERE pushed_at IS NOT NULL",
}


def upgrade() -> None:
    for name, on in INDEXES.items():
        op.execute(f"CREATE INDEX {name.split('.')[1]} ON {on}")


def downgrade() -> None:
    for name in INDEXES:
        op.execute(f"DROP INDEX {name}")
