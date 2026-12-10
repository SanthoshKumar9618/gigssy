"""Referral codes and free-unlock credits (F5.5).

Owner's rules (10 Dec 2026): every user has a personal code. A new person may enter one code
within 7 days of joining, before their first finished gig. When that person finishes their
first gig (as worker or client), BOTH people get one free contact unlock.

* ``referral_codes``: one code per user, made on first view.
* ``referrals``: who brought whom. ``referee_id`` is the primary key, so a person can be
  referred only once; ``qualified_at`` is set by the first ``GigCompleted``.
* ``unlock_credits``: one row per earned free unlock. ``UNIQUE (user_id, referee_id)`` makes a
  redelivered ``GigCompleted`` a no-op. ``order_id`` is set when the credit pays for an unlock.
* ``orders.gateway`` gains ``'credit'``: a free unlock is still an order (so the unlock row,
  ``orders_one_live_unlock`` and the admin views work unchanged), but no money moves, so it
  has no ``payments`` row and no ledger lines.

Revision ID: 0014_referral_credits
Revises: 0013_no_show_disputes
Create Date: 2026-12-10
"""

from __future__ import annotations

from alembic import op

revision: str = "0014_referral_credits"
down_revision: str | None = "0013_no_show_disputes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree', 'fake', 'credit'))"
    )
    op.execute(
        """
        CREATE TABLE payments.referral_codes (
          user_id     uuid PRIMARY KEY REFERENCES identity.users(id),
          code        text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
          created_at  timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        """
        CREATE TABLE payments.referrals (
          referee_id    uuid PRIMARY KEY REFERENCES identity.users(id),
          referrer_id   uuid NOT NULL REFERENCES identity.users(id),
          code          text NOT NULL,
          created_at    timestamptz NOT NULL DEFAULT now(),
          qualified_at  timestamptz,
          CHECK (referee_id <> referrer_id)
        )
        """
    )
    op.execute("CREATE INDEX referrals_referrer ON payments.referrals (referrer_id)")
    op.execute(
        """
        CREATE TABLE payments.unlock_credits (
          id          uuid PRIMARY KEY,
          user_id     uuid NOT NULL REFERENCES identity.users(id),
          referee_id  uuid NOT NULL REFERENCES payments.referrals(referee_id),
          granted_at  timestamptz NOT NULL DEFAULT now(),
          order_id    uuid UNIQUE REFERENCES payments.orders(id),
          used_at     timestamptz,
          UNIQUE (user_id, referee_id),
          CHECK ((order_id IS NULL) = (used_at IS NULL))
        )
        """
    )
    op.execute(
        "CREATE INDEX unlock_credits_unused ON payments.unlock_credits (user_id, granted_at) "
        "WHERE order_id IS NULL"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS payments.unlock_credits")
    op.execute("DROP TABLE IF EXISTS payments.referrals")
    op.execute("DROP TABLE IF EXISTS payments.referral_codes")
    # NOT VALID: existing 'credit' orders stay (unlock rows reference them).
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree', 'fake')) NOT VALID"
    )
