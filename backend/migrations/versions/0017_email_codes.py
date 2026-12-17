"""Email one-time codes (MSG91) while SMS waits for DLT approval.

* ``identity.users.phone_verified``: email sign-up stores the typed mobile number without
  checking it. Every account that exists today proved its phone by SMS code -> true; new
  rows default to false (the app always writes the value explicitly).
* ``identity.credentials.email_verified_at``: when a code sent to that email was entered.
* ``identity.otp_challenges.channel``: 'sms' or 'email'. The row's ``phone_hash`` already holds
  the target's lookup hash; email hashes are HMACs of "email:" + address, so a phone code and
  an email code can never match each other.

Revision ID: 0017_email_codes
Revises: 0016_worker_plan
Create Date: 2026-12-12
"""

from __future__ import annotations

from alembic import op

revision: str = "0017_email_codes"
down_revision: str | None = "0016_worker_plan"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("ALTER TABLE identity.users ADD COLUMN phone_verified boolean NOT NULL DEFAULT true")
    op.execute("ALTER TABLE identity.users ALTER COLUMN phone_verified SET DEFAULT false")
    op.execute("ALTER TABLE identity.credentials ADD COLUMN email_verified_at timestamptz")
    op.execute(
        "ALTER TABLE identity.otp_challenges ADD COLUMN channel text NOT NULL DEFAULT 'sms' "
        "CHECK (channel IN ('sms', 'email'))"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE identity.otp_challenges DROP COLUMN IF EXISTS channel")
    op.execute("ALTER TABLE identity.credentials DROP COLUMN IF EXISTS email_verified_at")
    op.execute("ALTER TABLE identity.users DROP COLUMN IF EXISTS phone_verified")
