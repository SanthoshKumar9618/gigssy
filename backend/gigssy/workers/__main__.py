"""Worker process entrypoint (CMD: python -m gigssy.workers)."""

from __future__ import annotations

import signal
import time

from gigssy.config import get_settings
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.shared.observability import get_logger
from gigssy.workers.relay import OutboxRelay

logger = get_logger("gigssy.workers")


def build_event_bus() -> EventBus:
    def _alert_dead_letter(handler: str, event_id: object, err: str) -> None:
        logger.error("event_dead_lettered", handler=handler, event_id=str(event_id), error=err)

    return EventBus(on_dead_letter=_alert_dead_letter)


def main() -> None:
    cfg = get_settings()
    running = True

    def _stop(*_args: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    _relay = OutboxRelay(build_event_bus())
    logger.info("worker_started", env=cfg.app_env)
    while running:
        time.sleep(1.0)
    logger.info("worker_stopped")


if __name__ == "__main__":
    main()
