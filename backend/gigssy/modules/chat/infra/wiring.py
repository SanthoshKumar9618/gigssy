"""Composition root for Chat (doc 5, DIP)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from gigssy.modules.chat.application.chat import (
    BlockLookup,
    ChatQueries,
    OpenChatOnAccept,
    SendMessage,
    UnlockLookup,
)
from gigssy.modules.chat.infra.postgres import SqlChatUoW, SqlPresence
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

    def __post_init__(self) -> None:
        self.hub = ChatHub()  # this API instance's sockets
        self.presence = SqlPresence(self.session_factory)

    def _uow(self) -> SqlChatUoW:
        return SqlChatUoW(self.session_factory)

    def send(self) -> SendMessage:
        return SendMessage(self._uow, self.is_unlocked, self.clock, self.blocked)

    def queries(self) -> ChatQueries:
        return ChatQueries(self._uow, self.clock)

    def on_applicant_accepted(self, event: DomainEvent) -> None:
        OpenChatOnAccept(self._uow, self.clock)(event)

    def is_online(self, user_id: uuid.UUID) -> bool:
        """For Notifications: push a chat message only if the recipient is offline."""
        return self.presence.seen_within(user_id, OFFLINE_AFTER_SECONDS)


def build_chat(
    session_factory: sessionmaker[Session],
    is_unlocked: UnlockLookup,
    blocked: BlockLookup | None = None,
) -> ChatServices:
    return ChatServices(session_factory, is_unlocked, blocked)
