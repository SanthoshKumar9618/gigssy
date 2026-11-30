"""Worker process entrypoint (CMD: python -m gigssy.workers).

Relays ``ops.outbox`` to event handlers every second (doc 8). Example: a reviewer approves a
KYC -> Trust writes ``KycDecided`` -> this loop delivers it -> Identity sets the badge.
"""

from __future__ import annotations

import signal
import time

from gigssy.composition import build_container
from gigssy.config import get_settings
from gigssy.shared.observability import get_logger

logger = get_logger("gigssy.workers")

POLL_INTERVAL_SECONDS = 1.0


def main() -> None:
    cfg = get_settings()
    cfg.assert_safe_for_environment()
    container = build_container(cfg)
    running = True

    def _stop(*_args: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)  # Cloud Run sends SIGTERM before stopping
    signal.signal(signal.SIGINT, _stop)  # Ctrl+C locally

    print(
        f"[worker] started (env={cfg.app_env}); relaying ops.outbox every {POLL_INTERVAL_SECONDS}s",
        flush=True,  # unbuffered: without it `docker compose logs worker` stays empty
    )
    try:
        while running:
            try:
                handled = container.relay.drain()
                if handled:
                    print(f"[worker] relayed {handled} event(s)", flush=True)
            except Exception:  # DB blip: log and retry next tick, never crash the loop
                logger.exception("outbox_relay_failed")
            time.sleep(POLL_INTERVAL_SECONDS)
    finally:
        container.dispose()
        print("[worker] stopped", flush=True)


if __name__ == "__main__":
    main()
