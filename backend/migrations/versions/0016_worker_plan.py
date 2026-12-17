"""Worker plan: ₹49 + GST a month instead of a fee per contact unlock (owner, 12 Dec 2026).

* ``plan_settings``: ONE row the admin edits (audited): which unlock model is on
  (``plan`` or the old ``per_unlock``), the base price, the GST rate (basis points, 1800 =
  18%, added ON TOP of the base), the plan length, and the free days for a new account and
  for a referral. Launch values: plan, ₹49, 18%, 30 days, 30 free days, 30 referral days.
* ``plan_access``: one row per user, ``access_until`` = the moment access ends. Every grant
  (welcome, referral, purchase, auto-pay, admin) extends it from max(now, access_until), so
  days stack and are never lost. The row is also the lock for that user (SELECT ... FOR
  UPDATE), so two grants at once can't both start from the same old end. Auto-pay state lives
  here too: a gateway subscription id plus the amount it was set up at.
* ``plan_grants``: the history behind ``access_until`` (why each day was given). Unique
  indexes make a repeat impossible: one welcome per user, one referral grant per (user,
  friend), one grant per paid order.
* ``orders``: kind ``subscription`` (a paid month; ``period_days`` says how long, and
  ``tax_paise`` the exact GST in the amount, because this price is GST-exclusive and the
  ledger must not back-calculate it). Gateway ``plan``: a contact unlocked by the plan, an
  order of ₹0 (no money, no payment row, no ledger line), so unlock rows and admin views keep
  working. One live (unpaid) plan order per user.
* ``ledger_entries.account`` gains ``revenue_subscription``.
* Existing accounts get 30 free days from today (owner: nobody is suddenly blocked); new
  accounts get their free days from sign-up, made by the API the first time it is needed.

Revision ID: 0016_worker_plan
Revises: 0015_more_categories
Create Date: 2026-12-12
"""

from __future__ import annotations

from alembic import op

revision: str = "0016_worker_plan"
down_revision: str | None = "0015_more_categories"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE payments.plan_settings (
          id             boolean PRIMARY KEY DEFAULT true CHECK (id),
          unlock_model   text NOT NULL CHECK (unlock_model IN ('plan', 'per_unlock')),
          base_paise     integer NOT NULL CHECK (base_paise BETWEEN 100 AND 100000),
          gst_bps        integer NOT NULL CHECK (gst_bps BETWEEN 0 AND 2800),
          period_days    integer NOT NULL CHECK (period_days BETWEEN 7 AND 366),
          welcome_days   integer NOT NULL CHECK (welcome_days BETWEEN 0 AND 366),
          referral_days  integer NOT NULL CHECK (referral_days BETWEEN 0 AND 366),
          updated_at     timestamptz NOT NULL DEFAULT now(),
          updated_by     uuid
        )
        """
    )
    op.execute(
        "INSERT INTO payments.plan_settings "
        "(unlock_model, base_paise, gst_bps, period_days, welcome_days, referral_days) "
        "VALUES ('plan', 4900, 1800, 30, 30, 30)"
    )
    op.execute(
        """
        CREATE TABLE payments.plan_access (
          user_id                  uuid PRIMARY KEY REFERENCES identity.users(id),
          access_until             timestamptz NOT NULL,
          autopay_status           text NOT NULL DEFAULT 'none'
                                   CHECK (autopay_status IN
                                          ('none', 'pending', 'active', 'halted', 'cancelled')),
          autopay_gateway          text,
          autopay_subscription_id  text,
          autopay_url              text,
          autopay_amount_paise     integer CHECK (autopay_amount_paise > 0),
          autopay_tax_paise        integer CHECK (autopay_tax_paise >= 0),
          autopay_period_days      integer CHECK (autopay_period_days BETWEEN 7 AND 366),
          reminded_for             timestamptz,  -- the access_until we last sent a reminder for
          created_at               timestamptz NOT NULL DEFAULT now(),
          updated_at               timestamptz NOT NULL DEFAULT now(),
          UNIQUE (autopay_gateway, autopay_subscription_id),
          CHECK ((autopay_status IN ('none')) = (autopay_subscription_id IS NULL))
        )
        """
    )
    op.execute("CREATE INDEX plan_access_until ON payments.plan_access (access_until)")
    op.execute(
        """
        CREATE TABLE payments.plan_grants (
          id          uuid PRIMARY KEY,
          user_id     uuid NOT NULL REFERENCES identity.users(id),
          source      text NOT NULL
                      CHECK (source IN ('welcome', 'referral', 'purchase', 'autopay', 'admin')),
          days        integer NOT NULL CHECK (days BETWEEN 1 AND 366),
          starts_at   timestamptz NOT NULL,
          ends_at     timestamptz NOT NULL,
          order_id    uuid UNIQUE REFERENCES payments.orders(id),
          referee_id  uuid,
          staff_id    uuid,
          note        text,
          created_at  timestamptz NOT NULL DEFAULT now(),
          CHECK (ends_at > starts_at),
          CHECK ((source IN ('purchase', 'autopay')) = (order_id IS NOT NULL)),
          CHECK ((source = 'referral') = (referee_id IS NOT NULL)),
          CHECK ((source = 'admin') = (staff_id IS NOT NULL))
        )
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX plan_grants_one_welcome ON payments.plan_grants (user_id) "
        "WHERE source = 'welcome'"
    )
    op.execute(
        "CREATE UNIQUE INDEX plan_grants_one_referral ON payments.plan_grants "
        "(user_id, referee_id) WHERE source = 'referral'"
    )
    op.execute("CREATE INDEX plan_grants_user ON payments.plan_grants (user_id, created_at DESC)")

    # -- orders: paid months, and ₹0 unlocks covered by the plan
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_kind_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_kind_check "
        "CHECK (kind IN ('unlock', 'boost', 'subscription'))"
    )
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree', 'fake', 'credit', 'plan'))"
    )
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_amount_paise_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_amount_paise_check "
        "CHECK (amount_paise > 0 OR (gateway = 'plan' AND amount_paise = 0))"
    )
    op.execute(
        "ALTER TABLE payments.orders "
        "ADD COLUMN tax_paise integer CHECK (tax_paise >= 0), "
        "ADD COLUMN period_days integer CHECK (period_days BETWEEN 7 AND 366)"
    )
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_subscription_period "
        "CHECK ((kind = 'subscription') = (period_days IS NOT NULL))"
    )
    op.execute(
        "CREATE UNIQUE INDEX orders_one_live_plan ON payments.orders (user_id) "
        "WHERE kind = 'subscription' AND status = 'created'"
    )
    op.execute("ALTER TABLE payments.ledger_entries DROP CONSTRAINT ledger_entries_account_check")
    op.execute(
        "ALTER TABLE payments.ledger_entries ADD CONSTRAINT ledger_entries_account_check "
        "CHECK (account IN ('gateway_clearing', 'revenue_unlock', 'revenue_boost', "
        "'revenue_subscription', 'refunds', 'gst_payable', 'gateway_fees'))"
    )

    # -- launch: every existing account gets 30 free days from today
    op.execute(
        "INSERT INTO payments.plan_access (user_id, access_until) "
        "SELECT id, now() + interval '30 days' FROM identity.users"
    )
    op.execute(
        "INSERT INTO payments.plan_grants (id, user_id, source, days, starts_at, ends_at, note) "
        "SELECT gen_random_uuid(), id, 'welcome', 30, now(), now() + interval '30 days', "
        "'launch: account existed before the plan' FROM identity.users"
    )


def downgrade() -> None:
    op.execute("DROP TABLE payments.plan_grants")
    op.execute("DROP TABLE payments.plan_access")
    op.execute("DROP TABLE payments.plan_settings")
    op.execute("DROP INDEX payments.orders_one_live_plan")
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_subscription_period")
    # NOT VALID: rows made while the plan was live stay (ledger and payments point at them).
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_kind_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_kind_check "
        "CHECK (kind IN ('unlock', 'boost')) NOT VALID"
    )
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_gateway_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_gateway_check "
        "CHECK (gateway IN ('razorpay', 'cashfree', 'fake', 'credit')) NOT VALID"
    )
    op.execute("ALTER TABLE payments.orders DROP CONSTRAINT orders_amount_paise_check")
    op.execute(
        "ALTER TABLE payments.orders ADD CONSTRAINT orders_amount_paise_check "
        "CHECK (amount_paise > 0) NOT VALID"
    )
    op.execute("ALTER TABLE payments.orders DROP COLUMN period_days, DROP COLUMN tax_paise")
    op.execute("ALTER TABLE payments.ledger_entries DROP CONSTRAINT ledger_entries_account_check")
    op.execute(
        "ALTER TABLE payments.ledger_entries ADD CONSTRAINT ledger_entries_account_check "
        "CHECK (account IN ('gateway_clearing', 'revenue_unlock', 'revenue_boost', 'refunds', "
        "'gst_payable', 'gateway_fees')) NOT VALID"
    )
