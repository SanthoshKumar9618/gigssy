"""Email / phone + password login (alongside OTP).

``identity.credentials``: at most one row per user, only for people who set a password.
* ``email_hash``: HMAC of the lower-cased email, UNIQUE, for "sign in with email" lookups.
  ``email_enc`` is the AES-GCM ciphertext (shown back to the owner, never searched).
* ``password_hash``: Argon2id string (salt + settings inside). Never the password.
* ``failed_attempts`` / ``locked_until``: 5 wrong passwords lock password login for 15 min.
  OTP login and "forgot password" still work, so a lock can't shut the owner out.

Revision ID: 0012_password_login
Revises: 0011_boosts
Create Date: 2026-12-03
"""

from __future__ import annotations

from alembic import op

revision: str = "0012_password_login"
down_revision: str | None = "0011_boosts"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE identity.credentials (
          user_id              uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
          email_hash           bytea UNIQUE,
          email_enc            bytea,
          password_hash        text,
          failed_attempts      integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
          locked_until         timestamptz,
          password_changed_at  timestamptz,
          created_at           timestamptz NOT NULL DEFAULT now(),
          updated_at           timestamptz NOT NULL DEFAULT now(),
          CHECK ((email_hash IS NULL) = (email_enc IS NULL))
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS identity.credentials")
