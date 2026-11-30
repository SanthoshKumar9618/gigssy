"""Chat bounded context: Conversation aggregate, deduped Messages, pre-unlock contact masking."""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum

from gigssy.shared.kernel import DomainError, DomainEvent, Forbidden

_PHONE_RE = re.compile(r"(?:\+?91[-\s]?)?[6-9]\d{9}")
_URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)


class MessageKind(StrEnum):
    TEXT = "text"
    SYSTEM = "system"


def mask_contact_before_unlock(body: str, is_unlocked: bool) -> str:
    """Mask phone numbers & external links pre-unlock to block fee bypass (doc 3 & 6)."""
    if is_unlocked:
        return body
    masked = _PHONE_RE.sub("[phone hidden until unlock]", body)
    return _URL_RE.sub("[link hidden until unlock]", masked)


@dataclass(frozen=True)
class ChatMessage:
    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID | None
    client_msg_id: uuid.UUID | None
    body: str
    created_at: datetime
    kind: MessageKind = MessageKind.TEXT


@dataclass
class Conversation:
    id: uuid.UUID
    job_id: uuid.UUID
    application_id: uuid.UUID
    participants: set[uuid.UUID]
    last_message_at: datetime | None = None
    _seen_client_msgs: set[tuple[uuid.UUID | None, uuid.UUID]] = field(
        default_factory=set, repr=False
    )
    _events: list[DomainEvent] = field(default_factory=list, repr=False)

    def pull_events(self) -> list[DomainEvent]:
        events, self._events = self._events, []
        return events

    def post_message(
        self,
        msg_id: uuid.UUID,
        sender_id: uuid.UUID,
        body: str,
        now: datetime,
        is_unlocked: bool,
        client_msg_id: uuid.UUID | None = None,
    ) -> ChatMessage | None:
        if sender_id not in self.participants:
            raise Forbidden("not a conversation participant")
        cleaned = body.strip()
        if not 1 <= len(cleaned) <= 2000:
            raise DomainError("message length must be 1..2000")
        if client_msg_id is not None:
            dedupe_key = (sender_id, client_msg_id)
            if dedupe_key in self._seen_client_msgs:
                return None  # idempotent WS/HTTP retry
            self._seen_client_msgs.add(dedupe_key)
        safe_body = mask_contact_before_unlock(cleaned, is_unlocked)
        self.last_message_at = now
        msg = ChatMessage(
            id=msg_id,
            conversation_id=self.id,
            sender_id=sender_id,
            client_msg_id=client_msg_id,
            body=safe_body,
            created_at=now,
        )
        recipients = [str(uid) for uid in self.participants if uid != sender_id]
        self._events.append(
            DomainEvent(
                "MessageSent",
                self.id,
                {
                    "conversation_id": str(self.id),
                    "message_id": str(msg.id),
                    "sender_id": str(sender_id),
                    "recipient_id": recipients[0] if recipients else "",
                },
            )
        )
        return msg
