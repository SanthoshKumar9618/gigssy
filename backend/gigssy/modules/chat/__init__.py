"""Chat public module interface and DTOs (doc 3 & 6)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class ConversationDTO:
    conversation_id: uuid.UUID
    job_id: uuid.UUID
    application_id: uuid.UUID


class ChatGateway(Protocol):
    def open_conversation(
        self,
        job_id: uuid.UUID,
        application_id: uuid.UUID,
        client_id: uuid.UUID,
        freelancer_id: uuid.UUID,
    ) -> ConversationDTO: ...
