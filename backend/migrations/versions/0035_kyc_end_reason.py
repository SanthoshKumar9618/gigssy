"""Why an unfinished DigiLocker check ended (29 Dec 2026).

``end_reason`` on a ``superseded`` row: the person cancelled on the provider's page, the link
ran out, nobody finished it within a day, or a newer check replaced it. The app says which one,
so "start again" is not a surprise. Older rows stay NULL: we don't know, and say nothing.

Revision ID: 0035_kyc_end_reason
Revises: 0034_kyc_identity
"""

from __future__ import annotations

from alembic import op

revision: str = "0035_kyc_end_reason"
down_revision: str | None = "0034_kyc_identity"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE trust.kyc_submissions ADD COLUMN end_reason text "
        "CONSTRAINT kyc_submissions_end_reason_check CHECK "
        "(end_reason IS NULL OR (status = 'superseded' "
        "AND end_reason IN ('cancelled','expired','abandoned','replaced')))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE trust.kyc_submissions DROP COLUMN end_reason")
