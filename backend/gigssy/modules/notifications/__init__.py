"""Notifications public module interface and DTOs."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class InboxItemDTO:
    id: uuid.UUID
    user_id: uuid.UUID
    type: str
    title: str
    body: str
    read_at: datetime | None
