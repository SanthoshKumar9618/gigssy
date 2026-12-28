"""Three worker plans with GST-included prices (owner, 24 Dec 2026).

* ``plan_options``: 1 month ₹59, 6 months ₹299, 1 year ₹529. The admin changes the prices.
* ``plan_settings.gstin``: Gigssy's GST number, printed on receipts.
* Unpaid orders at the old price are closed, so nobody resumes one. If such an order is paid
  after all, its days are still given (webhook, or reconciliation for 24 hours).

``plan_settings.base_paise`` and ``period_days`` stay for now, unread: an API copy still on the
old code needs them while a release rolls out.

Revision ID: 0032_plan_options
Revises: 0031_rating_moderation
"""

from __future__ import annotations

from alembic import op

revision: str = "0032_plan_options"
down_revision: str | None = "0031_rating_moderation"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE payments.plan_options (
          code        text PRIMARY KEY CHECK (code IN ('month', 'half_year', 'year')),
          period_days integer NOT NULL CHECK (period_days BETWEEN 7 AND 366),
          price_paise integer NOT NULL CHECK (price_paise BETWEEN 100 AND 1000000),
          sort_order  integer NOT NULL
        )
        """
    )
    op.execute(
        "INSERT INTO payments.plan_options (code, period_days, price_paise, sort_order) VALUES "
        "('month', 30, 5900, 1), ('half_year', 182, 29900, 2), ('year', 365, 52900, 3)"
    )
    op.execute("ALTER TABLE payments.plan_settings ADD COLUMN gstin text")
    op.execute(
        "UPDATE payments.orders SET status = 'expired' "
        "WHERE kind = 'subscription' AND status = 'created'"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE payments.plan_settings DROP COLUMN gstin")
    op.execute("DROP TABLE payments.plan_options")
