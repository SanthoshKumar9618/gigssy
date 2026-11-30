"""In-memory Chat repository and WebSocket connection manager."""

from __future__ import annotations

import uuid
from collections import defaultdict

from gigssy.modules.chat.domain.models import ChatMessage, Conversation
from gigssy.shared.kernel import NotFound


class InMemoryChatRepository:
    def __init__(self) -> None:
        self.conversations: dict[uuid.UUID, Conversation] = {}
        self.messages: dict[uuid.UUID, list[ChatMessage]] = defaultdict(list)

    def get_conversation(self, conversation_id: uuid.UUID) -> Conversation:
        if conversation_id not in self.conversations:
            raise NotFound("conversation")
        return self.conversations[conversation_id]

    def get_by_application(self, application_id: uuid.UUID) -> Conversation | None:
        for conv in self.conversations.values():
            if conv.application_id == application_id:
                return conv
        return None

    def save_conversation(self, conv: Conversation) -> None:
        self.conversations[conv.id] = conv

    def save_message(self, msg: ChatMessage) -> None:
        self.messages[msg.conversation_id].append(msg)
