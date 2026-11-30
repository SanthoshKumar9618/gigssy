"""Notifications public module interface and DTOs."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any


@dataclass(frozen=True)
class InboxItemDTO:
    id: uuid.UUID
    user_id: uuid.UUID
    type: str
    title: str
    body: str
    read_at: datetime | None
    created_at: datetime | None = None
    data: dict[str, Any] = field(default_factory=dict)
