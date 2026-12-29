"""What a DigiLocker check says about the person (28 Dec 2026).

* ``verified_name``: the name on the document, so a reviewer can compare it with the profile;
  emptied when the check is refused or the account is deleted.
* ``adult``: 18 or older by the document. The date of birth itself is not stored.
* ``identity_hash``: a keyed hash of the document's identity. ``kyc_one_identity`` lets one
  document verify one account only, also when two are approved at the same moment.
* a new reject reason, ``under_age``.

Revision ID: 0034_kyc_identity
Revises: 0033_plan_refunds
"""

from __future__ import annotations

from alembic import op

revision: str = "0034_kyc_identity"
down_revision: str | None = "0033_plan_refunds"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None

_REASONS = (
    "'blurry','mismatch_face','mismatch_name','expired_id','tampered','other',"
    "'liveness_failed','document_not_verified'"
)


def _reasons(allowed: str) -> None:
    op.execute(
        "ALTER TABLE trust.kyc_submissions "
        "DROP CONSTRAINT kyc_submissions_reject_reason_check, "
        "ADD CONSTRAINT kyc_submissions_reject_reason_check "
        f"CHECK (reject_reason IN ({allowed}))"
    )


def upgrade() -> None:
    """asyncpg runs one statement per call, so each is its own ``op.execute``."""
    op.execute(
        "ALTER TABLE trust.kyc_submissions "
        "ADD COLUMN verified_name text CHECK (length(verified_name) <= 120), "
        "ADD COLUMN adult boolean, "
        "ADD COLUMN identity_hash text"
    )
    op.execute(
        "CREATE UNIQUE INDEX kyc_one_identity ON trust.kyc_submissions (identity_hash) "
        "WHERE status = 'approved' AND identity_hash IS NOT NULL"
    )
    _reasons(_REASONS + ",'under_age'")


def downgrade() -> None:
    op.execute(
        "UPDATE trust.kyc_submissions SET reject_reason = 'other' WHERE reject_reason = 'under_age'"
    )
    _reasons(_REASONS)
    op.execute("DROP INDEX trust.kyc_one_identity")
    op.execute(
        "ALTER TABLE trust.kyc_submissions "
        "DROP COLUMN identity_hash, DROP COLUMN adult, DROP COLUMN verified_name"
    )
