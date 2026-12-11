"""Pilot categories, 7 -> 21 (owner, 11 Dec 2026): short local jobs people in Bengaluru hire for.

Adds 14 categories (baby care left out on purpose: the owner doesn't want child care on the
platform). Five need a police check, because the worker enters a home or guards people or
property: lifeguard, security_guard, house_cleaning, home_cook, handyman.

Each new category gets the same launch prices as the old ones, from 2026-12-01 like the
first seed: unlock ₹49 with a police check, ₹29 without; boost URGENT ₹49, WIDE ₹29. After
this, admins add and change categories in the console (``/admin/v1/categories``), never in
a migration.

``ON CONFLICT DO NOTHING``: a code an admin already created by hand is left as it is.

Revision ID: 0015_more_categories
Revises: 0014_referral_credits
Create Date: 2026-12-11
"""

from __future__ import annotations

from alembic import op

revision: str = "0015_more_categories"
down_revision: str | None = "0014_referral_credits"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

# (code, name, requires_police_check, sort_order). "other" stays last at 99.
NEW_CATEGORIES: list[tuple[str, str, bool, int]] = [
    ("catering", "Catering and serving", False, 62),
    ("lifeguard", "Lifeguard (swimming pools)", True, 63),
    ("security_guard", "Security guard", True, 64),
    ("house_cleaning", "House cleaning", True, 65),
    ("home_cook", "Home cook", True, 66),
    ("movers_helper", "Packers and movers helper", False, 67),
    ("warehouse", "Warehouse and loading", False, 68),
    ("promoter", "Brand promoter", False, 69),
    ("retail_staff", "Shop and retail staff", False, 70),
    ("office_help", "Office help and data entry", False, 71),
    ("photo_video", "Photography and video", False, 72),
    ("decoration", "Decoration and event setup", False, 73),
    ("handyman", "Handyman (plumbing, electrical)", True, 74),
    ("gardening", "Gardening", False, 75),
]
CODES = ", ".join(f"'{c[0]}'" for c in NEW_CATEGORIES)


def upgrade() -> None:
    # Values come from the list above, never from input: safe to format into the SQL.
    rows = ",\n".join(
        f"('{code}', '{name}', {'true' if police else 'false'}, {sort})"
        for code, name, police, sort in NEW_CATEGORIES
    )
    op.execute(
        "INSERT INTO kernel.categories (code, name, requires_police_check, sort_order) "
        f"VALUES {rows} ON CONFLICT (code) DO NOTHING"
    )
    op.execute(
        f"""
        INSERT INTO payments.price_book (kind, category_code, amount_paise, valid_from)
        SELECT k.kind, c.code,
               CASE WHEN k.kind = 'unlock'
                    THEN CASE WHEN c.requires_police_check THEN 4900 ELSE 2900 END
                    ELSE k.paise END,
               '2026-12-01'
        FROM kernel.categories c
        CROSS JOIN (VALUES ('unlock', 0), ('boost_urgent', 4900), ('boost_wide', 2900))
             AS k(kind, paise)
        WHERE c.code IN ({CODES})
          AND NOT EXISTS (SELECT 1 FROM payments.price_book p
                          WHERE p.kind = k.kind AND p.category_code = c.code)
        """
    )


def downgrade() -> None:
    # Fails on purpose (foreign key) if gigs were already posted in one of these categories.
    op.execute(f"DELETE FROM payments.price_book WHERE category_code IN ({CODES})")
    op.execute(f"DELETE FROM kernel.categories WHERE code IN ({CODES})")
