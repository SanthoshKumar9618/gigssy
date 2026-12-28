"""Chat public module interface and DTOs (doc 3 & 6)."""

from __future__ import annotations

import uuid
from dataclasses import dataclass


@dataclass(frozen=True)
class ConversationDTO:
    conversation_id: uuid.UUID
    job_id: uuid.UUID
    application_id: uuid.UUID
