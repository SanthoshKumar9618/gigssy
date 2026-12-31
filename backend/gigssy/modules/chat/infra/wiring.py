"""Composition root for Chat (doc 5, DIP)."""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.chat.application.chat import (
    BlockLookup,
    ChatQueries,
    OpenChatOnAccept,
    SendMessage,
    SuspendedLookup,
    UnlockLookup,
)
from gigssy.modules.chat.infra.postgres import MessageRow, SqlChatUoW, SqlPresence
from gigssy.modules.chat.infra.realtime import ChatHub
from gigssy.shared.kernel import Clock, DomainEvent, SystemClock

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

OFFLINE_AFTER_SECONDS = 60  # 2 missed heartbeats (every 25 s) + slack


@dataclass
class ChatServices:
    session_factory: sessionmaker[Session]
    is_unlocked: UnlockLookup  # Payments' answer, via the composition root
    blocked: BlockLookup | None = None  # Safety's answer: a block either way stops chat
    clock: Clock = field(default_factory=SystemClock)
    hidden_from: Callable[[uuid.UUID], frozenset[uuid.UUID]] | None = None  # F4.2 chat list
    is_suspended: SuspendedLookup | None = None  # Safety's answer; they can read, not write

    def __post_init__(self) -> None:
        self.hub = ChatHub()  # this API instance's sockets
        self.presence = SqlPresence(self.session_factory)

    def _uow(self) -> SqlChatUoW:
        return SqlChatUoW(self.session_factory)

    def send(self) -> SendMessage:
        return SendMessage(self._uow, self.is_unlocked, self.clock, self.blocked, self.is_suspended)

    def queries(self) -> ChatQueries:
        return ChatQueries(self._uow, self.clock, self.hidden_from)

    def on_applicant_accepted(self, event: DomainEvent) -> None:
        OpenChatOnAccept(self._uow, self.clock)(event)

    def is_online(self, user_id: uuid.UUID) -> bool:
        """For Notifications: push a chat message only if the recipient is offline."""
        return self.presence.seen_within(user_id, OFFLINE_AFTER_SECONDS)

    def between_on_gig(
        self, job_id: uuid.UUID, a: uuid.UUID, b: uuid.UUID, limit: int = 500
    ) -> tuple[list[MessageRow], bool]:
        """For Safety's report page (A3): the newest messages of these two on this gig, oldest
        first, and whether older ones were left out."""
        with self._uow() as uow:
            conversation = uow.chat.on_gig(job_id, a, b)
            if conversation is None:
                return [], False
            newest = uow.chat.history(conversation, None, limit + 1)
        return newest[:limit][::-1], len(newest) > limit

    # -- DPDP (Phase 4d)
    def erase_user(self, user_id: uuid.UUID, keep_bodies: bool) -> None:
        """Their messages lose the sender; the text is kept only while a report about them is
        open (evidence, doc 4), otherwise replaced. Presence row deleted."""
        from sqlalchemy import text

        with self.session_factory.begin() as s:
            s.execute(
                text(
                    "UPDATE chat.messages SET sender_id = NULL, "
                    "body = CASE WHEN CAST(:keep AS boolean) "
                    "THEN body ELSE '[message deleted]' END WHERE sender_id = :u"
                ),
                {"u": user_id, "keep": keep_bodies},
            )
            s.execute(text("DELETE FROM chat.presence WHERE user_id = :u"), {"u": user_id})

    def export_for(self, user_id: uuid.UUID) -> dict[str, object]:
        from sqlalchemy import text

        with self.session_factory() as s:
            sent = [
                dict(r)
                for r in s.execute(
                    text(
                        "SELECT conversation_id, body, created_at FROM chat.messages "
                        "WHERE sender_id = :u ORDER BY created_at"
                    ),
                    {"u": user_id},
                ).mappings()
            ]
        return {"messages_sent": sent}


def build_chat(
    session_factory: sessionmaker[Session],
    is_unlocked: UnlockLookup,
    blocked: BlockLookup | None = None,
) -> ChatServices:
    return ChatServices(session_factory, is_unlocked, blocked)
