"""Console notification channels for offline local docker-compose development.

The real FCM adapter (doc 10, Phase 2) plugs in here behind the same ``send`` signature once
Firebase credentials exist; nothing else changes (Strategy pattern, doc 7).
"""

from __future__ import annotations

import uuid
from collections import deque

from gigssy.shared.observability import get_logger

logger = get_logger(__name__)


class ConsolePushChannel:
    name: str = "push"

    def __init__(self, keep_last: int = 1000) -> None:
        # Bounded, so a long-running worker never grows memory; tests read it.
        self.sent: deque[tuple[uuid.UUID, str, str]] = deque(maxlen=keep_last)

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        self.sent.append((user_id, title, body))
        logger.info("push_console_sent", extra={"user_id": str(user_id), "title": title})


class ConsoleSmsChannel:
    name: str = "sms"

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        logger.info("sms_console_sent", extra={"user_id": str(user_id), "title": title})
