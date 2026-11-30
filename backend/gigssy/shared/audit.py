"""Append-only audit trail (doc 3 and doc 4: ``ops.audit_log``).

Every staff action and every view of personal data (``pii.view``) is written here, in the
same transaction as the action itself. The table has a trigger that rejects UPDATE and
DELETE, so nobody (not even an admin with SQL access) can quietly rewrite history.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


@dataclass(frozen=True)
class AuditEntry:
    actor_id: uuid.UUID | None
    actor_kind: str  # 'user' | 'staff' | 'system'
    action: str  # e.g. 'kyc.approve', 'pii.view'
    entity_type: str
    entity_id: uuid.UUID | None
    data: dict[str, Any] = field(default_factory=dict)
    ip: str | None = None


class AuditWriter(Protocol):
    def append(self, entry: AuditEntry) -> None: ...


class InMemoryAuditLog:
    def __init__(self) -> None:
        self.entries: list[AuditEntry] = []

    def append(self, entry: AuditEntry) -> None:
        self.entries.append(entry)


class SqlAuditLog:
    """Writes into ``ops.audit_log`` on the caller's session (same transaction)."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def append(self, entry: AuditEntry) -> None:
        from sqlalchemy import text

        self._s.execute(
            text(
                """
                INSERT INTO ops.audit_log
                    (actor_id, actor_kind, action, entity_type, entity_id, data, ip)
                VALUES (:actor_id, :actor_kind, :action, :entity_type, :entity_id,
                        CAST(:data AS jsonb), CAST(:ip AS inet))
                """
            ),
            {
                "actor_id": entry.actor_id,
                "actor_kind": entry.actor_kind,
                "action": entry.action,
                "entity_type": entry.entity_type,
                "entity_id": entry.entity_id,
                "data": json.dumps(entry.data, default=str),
                "ip": entry.ip,
            },
        )
