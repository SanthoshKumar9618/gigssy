"""Phase 3c: chat presence (for "push only when offline") and the retry-dedupe lookup index.

* ``chat.presence``: the WebSocket heartbeat (every 25 s) stamps ``last_seen_at``. The worker
  pushes a "new message" notification only if the recipient hasn't been seen for 60 s
  (doc 1: push only when the recipient is offline). Stored in the DB, not in API memory,
  because the API can run as several instances.
* ``messages_client_msg``: the schema's unique ``messages_dedupe`` index must include
  ``created_at`` (Postgres requires the partition key in unique indexes on partitioned
  tables), so it can't catch an app retry, which gets a new ``created_at``. Dedupe is done in
  code, under a row lock on the conversation; this index makes that lookup fast.

Revision ID: 0007_chat_presence_and_dedupe
Revises: 0006_refunds_system_and_retries
Create Date: 2026-12-01
"""

from __future__ import annotations

from alembic import op

revision: str = "0007_chat_presence_and_dedupe"
down_revision: str | None = "0006_refunds_system_and_retries"
branch_labels: tuple[str, ...] | None = None
depends_on: tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE chat.presence (
          user_id      uuid PRIMARY KEY REFERENCES identity.users(id) ON DELETE CASCADE,
          last_seen_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX messages_client_msg ON chat.messages "
        "(conversation_id, sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS chat.messages_client_msg")
    op.execute("DROP TABLE IF EXISTS chat.presence")
