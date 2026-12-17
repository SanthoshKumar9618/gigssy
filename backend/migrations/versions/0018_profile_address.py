"""Optional home address on the profile (owner, 17 Dec 2026), any place in India.

``identity.users.address_enc``: AES-256-GCM of a small JSON object (line, city, state, pincode).
It is PII, so it is encrypted like the phone, shown only to its owner, included in the data
export and cleared when the account is erased. NULL = not given.

Revision ID: 0018_profile_address
Revises: 0017_email_codes
Create Date: 2026-12-17
"""

from __future__ import annotations

from alembic import op

revision: str = "0018_profile_address"
down_revision: str | None = "0017_email_codes"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE identity.users ADD COLUMN address_enc bytea")


def downgrade() -> None:
    op.execute("ALTER TABLE identity.users DROP COLUMN IF EXISTS address_enc")
