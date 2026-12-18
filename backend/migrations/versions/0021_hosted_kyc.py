"""Hosted KYC (K1, 18 Dec 2026): DigiLocker document + selfie liveness + face match.

The person verifies on the KYC provider's page, not by uploading photos to us, so a
``trust.kyc_submissions`` row can now be ``method = 'hosted'``:

* no photo files (front/selfie may be empty), and the ID type is only known when the
  provider reports back;
* ``pending`` while the person is still on the provider's page (one per user);
* ``provider`` + ``provider_ref`` link the row to the provider's session (unique, so a
  webhook delivered twice finds the same row);
* ``decided_by``: ``staff`` (a reviewer) or ``auto`` (all three checks passed / failed).

``trust.verification_checks`` keeps one row per check (digilocker, liveness, face_match):
the result, a 0-100 score and the provider's code. Never the document or the selfie.

Revision ID: 0021_hosted_kyc
Revises: 0020_worker_heartbeats
Create Date: 2026-12-18
"""

from __future__ import annotations

from alembic import op

revision: str = "0021_hosted_kyc"
down_revision: str | None = "0020_worker_heartbeats"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


_UPGRADE = (
    """
    ALTER TABLE trust.kyc_submissions
              ALTER COLUMN id_type DROP NOT NULL,
              ALTER COLUMN front_media_id DROP NOT NULL,
              ALTER COLUMN selfie_media_id DROP NOT NULL,
              ADD COLUMN method text NOT NULL DEFAULT 'manual'
                  CONSTRAINT kyc_method_check CHECK (method IN ('manual','hosted')),
              ADD COLUMN provider text,
              ADD COLUMN provider_ref text,
              ADD COLUMN decided_by text
                  CONSTRAINT kyc_decided_by_check CHECK (decided_by IN ('staff','auto'))
    """,
    """
    UPDATE trust.kyc_submissions SET decided_by = 'staff' WHERE decided_at IS NOT NULL
    """,
    """
    ALTER TABLE trust.kyc_submissions
              DROP CONSTRAINT kyc_submissions_status_check,
              ADD CONSTRAINT kyc_submissions_status_check
                  CHECK (status IN ('pending','in_review','approved','rejected','superseded')),
              DROP CONSTRAINT kyc_submissions_reject_reason_check,
              ADD CONSTRAINT kyc_submissions_reject_reason_check CHECK (reject_reason IN
                  ('blurry','mismatch_face','mismatch_name','expired_id','tampered','other',
                   'liveness_failed','document_not_verified')),
              -- photo KYC still needs its photos and an ID type
              ADD CONSTRAINT kyc_manual_has_photos CHECK (method <> 'manual' OR
                  (front_media_id IS NOT NULL AND selfie_media_id IS NOT NULL
                   AND id_type IS NOT NULL)),
              ADD CONSTRAINT kyc_hosted_has_ref CHECK (method <> 'hosted' OR
                  (provider IS NOT NULL AND provider_ref IS NOT NULL)),
              ADD CONSTRAINT kyc_approved_has_id_type CHECK (status <> 'approved' OR
                  id_type IS NOT NULL),
              ADD CONSTRAINT kyc_decided_has_who CHECK ((decided_at IS NULL) = (decided_by IS NULL))
    """,
    """
    -- one provider session = one row (webhook redeliveries find it)
            CREATE UNIQUE INDEX kyc_provider_ref ON trust.kyc_submissions (provider, provider_ref)
              WHERE provider_ref IS NOT NULL
    """,
    """
    -- at most one unfinished provider session per user
            CREATE UNIQUE INDEX kyc_one_pending ON trust.kyc_submissions (user_id)
              WHERE status = 'pending'
    """,
    """
    CREATE TABLE trust.verification_checks (
              id             uuid PRIMARY KEY,
              submission_id  uuid NOT NULL REFERENCES trust.kyc_submissions(id) ON DELETE CASCADE,
              check_type     text NOT NULL
                             CHECK (check_type IN ('digilocker','liveness','face_match')),
              status         text NOT NULL CHECK (status IN ('passed','failed','error')),
              score          numeric(5,2) CHECK (score BETWEEN 0 AND 100),
              result_code    text CHECK (length(result_code) <= 64),
              created_at     timestamptz NOT NULL DEFAULT now(),
              UNIQUE (submission_id, check_type)
            )
    """,
)


_DOWNGRADE = (
    """
    DROP TABLE IF EXISTS trust.verification_checks
    """,
    """
    DELETE FROM trust.kyc_submissions WHERE method = 'hosted'
    """,
    """
    DROP INDEX IF EXISTS trust.kyc_one_pending
    """,
    """
    DROP INDEX IF EXISTS trust.kyc_provider_ref
    """,
    """
    UPDATE trust.kyc_submissions SET reject_reason = 'other'
              WHERE reject_reason IN ('liveness_failed','document_not_verified')
    """,
    """
    ALTER TABLE trust.kyc_submissions
              DROP CONSTRAINT kyc_decided_has_who,
              DROP CONSTRAINT kyc_approved_has_id_type,
              DROP CONSTRAINT kyc_hosted_has_ref,
              DROP CONSTRAINT kyc_manual_has_photos,
              DROP CONSTRAINT kyc_submissions_reject_reason_check,
              ADD CONSTRAINT kyc_submissions_reject_reason_check CHECK (reject_reason IN
                  ('blurry','mismatch_face','mismatch_name','expired_id','tampered','other')),
              DROP CONSTRAINT kyc_submissions_status_check,
              ADD CONSTRAINT kyc_submissions_status_check
                  CHECK (status IN ('in_review','approved','rejected','superseded')),
              DROP COLUMN decided_by,
              DROP COLUMN provider_ref,
              DROP COLUMN provider,
              DROP COLUMN method,
              ALTER COLUMN selfie_media_id SET NOT NULL,
              ALTER COLUMN front_media_id SET NOT NULL,
              ALTER COLUMN id_type SET NOT NULL
    """,
)


def upgrade() -> None:
    """asyncpg runs one statement per call, so each is its own ``op.execute``."""
    for statement in _UPGRADE:
        op.execute(statement)


def downgrade() -> None:
    for statement in _DOWNGRADE:
        op.execute(statement)
