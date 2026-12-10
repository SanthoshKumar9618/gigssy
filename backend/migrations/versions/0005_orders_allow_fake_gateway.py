"""Phase 3a: allow the local 'fake' payment gateway in payments.orders.

Local and test runs use a signed fake gateway (same HMAC webhook rules as Razorpay). Staging
and production can't write 'fake' rows: the app refuses to start there with
PAYMENT_GATEWAY=fake (``Settings.assert_safe_for_environment``) and never registers the fake
gateway outside local/test.

Revision ID: 0005_orders_allow_fake_gateway
Revises: 0004_jobs_status_history
Create Date: 2026-11-30
"""

from __future__ import annotations

from alembic import op

revision: str = "0005_orders_allow_fake_gateway"
down_revision: str | None = "0004_jobs_status_history"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree', 'fake'))"
    )


def downgrade() -> None:
    # NOT VALID: new rows must be razorpay/cashfree again, but existing local 'fake' orders
    # stay (payments, unlocks and ledger lines reference them; money history is never deleted).
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree')) NOT VALID"
    )
