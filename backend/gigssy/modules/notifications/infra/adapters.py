"""Console notification channels for offline local docker-compose development."""

from __future__ import annotations

import uuid

from gigssy.shared.observability import get_logger

logger = get_logger(__name__)


class ConsolePushChannel:
    name: str = "push"

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        logger.info("push_console_sent", user_id=str(user_id), title=title)


class ConsoleSmsChannel:
    name: str = "sms"

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        logger.info("sms_console_sent", user_id=str(user_id), title=title)
