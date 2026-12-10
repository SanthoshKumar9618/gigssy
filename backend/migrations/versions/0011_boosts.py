"""B5: paid boosts / URGENT (BR-18).

* Starting boost prices in the price book (kind ``boost_urgent`` / ``boost_wide``), every
  category, from 2026-12-01. After this, ADMINS set prices (``POST /admin/v1/prices``),
  which ends the old row and adds a new one, so old orders keep their price.
* ``orders_one_live_boost``: at most ONE unpaid boost order per job and tier, so a double
  tap cannot open two checkouts. Paid orders are not in the index: after a boost ends the
  client may buy another.

Revision ID: 0011_boosts
Revises: 0010_deletion_saga
Create Date: 2026-12-01
"""

from __future__ import annotations

from alembic import op

revision: str = "0011_boosts"
down_revision: str | None = "0010_deletion_saga"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

URGENT_PAISE = 4900  # ₹49 incl. GST
WIDE_PAISE = 2900  # ₹29 incl. GST


def upgrade() -> None:
    op.execute(
        f"""
        INSERT INTO payments.price_book (kind, category_code, amount_paise, valid_from)
        SELECT k.kind, c.code, k.paise, '2026-12-01'
        FROM kernel.categories c
        CROSS JOIN (VALUES ('boost_urgent', {URGENT_PAISE}), ('boost_wide', {WIDE_PAISE}))
             AS k(kind, paise)
        ON CONFLICT DO NOTHING
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS orders_one_live_boost ON payments.orders "
        "(job_id, boost_tier) WHERE kind = 'boost' AND status = 'created'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS payments.orders_one_live_boost")
    op.execute("DELETE FROM payments.price_book WHERE kind IN ('boost_urgent', 'boost_wide')")
