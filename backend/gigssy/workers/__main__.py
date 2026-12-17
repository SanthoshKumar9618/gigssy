"""Worker process entrypoint (CMD: python -m gigssy.workers).

Every second it relays ``ops.outbox`` to event handlers (doc 8). Example: a reviewer approves
a KYC -> Trust writes ``KycDecided`` -> this loop delivers it -> Identity sets the badge.

It also runs periodic jobs (doc 8 "singleton cron"); each runs once at startup, then on its
interval:

* BR-17 job expiry sweep: every 5 minutes
* monthly partitions for chat.messages / ops.audit_log: daily
* KYC file retention purge (decision + 30 days): daily
* payment reconciliation (orders unpaid after 15 min; expire after 24 h): every 15 minutes
* refunds: approved refunds go to the gateway every minute (5 failures -> admin queue)
* worker plan: "ends in 3 days" reminders (PlanEndingSoon), people without auto-pay: hourly
* ledger balance check (debits = credits per transaction): daily; logs an error if not 0
* timed suspensions that ran out are lifted (user reinstated): every 5 minutes
* police clearances past valid_until expire (badge -> 'expired'): daily
* DPDP: accounts past the 7-day undo window start erasure (AccountErasureDue): hourly

Several worker instances may run these at once safely: the expiry sweep re-checks each job
under a row lock, partition creation checks "exists" first, and the purge uses
``FOR UPDATE SKIP LOCKED``.
"""

from __future__ import annotations

import signal
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from gigssy.composition import Container, build_container
from gigssy.config import get_settings
from gigssy.shared.db import database_label
from gigssy.shared.observability import get_logger

logger = get_logger("gigssy.workers")

POLL_INTERVAL_SECONDS = 1.0
MINUTE, DAY = 60.0, 86_400.0


@dataclass
class PeriodicJob:
    name: str
    every_seconds: float
    run: Callable[[], object]
    next_at: float = 0.0  # 0 = run at startup

    def tick(self, now: float) -> None:
        if now < self.next_at:
            return
        self.next_at = now + self.every_seconds
        try:
            result = self.run()
            if result:  # a count > 0 or a non-empty list: worth a log line
                print(f"[worker] {self.name}: {result}", flush=True)
        except Exception:  # log and retry on the next interval; never crash the loop
            logger.exception("periodic_job_failed", extra={"job": self.name})


def periodic_jobs(c: Container) -> list[PeriodicJob]:
    return [
        PeriodicJob("expired unfilled jobs (BR-17)", 5 * MINUTE, lambda: c.jobs.expire_due()()),
        PeriodicJob(
            "created partitions", DAY, lambda: c.partitions.ensure(datetime.now(UTC).date())
        ),
        PeriodicJob("purged KYC files (retention)", DAY, c.media.purge_expired),
        PeriodicJob("payment reconciliation", 15 * MINUTE, lambda: c.payments.reconcile()()),
        PeriodicJob("refunds sent to gateway", MINUTE, lambda: c.payments.process_refunds()()),
        PeriodicJob(
            "plan ending reminders queued", 60 * MINUTE, lambda: c.payments.plan_reminders()()
        ),
        PeriodicJob("UNBALANCED ledger transactions", DAY, c.payments.check_ledger),
        PeriodicJob("suspensions ended", 5 * MINUTE, lambda: c.safety.expire_suspensions()()),
        PeriodicJob("police clearances expired", DAY, lambda: c.trust.expire_police_clearances()()),
        PeriodicJob(
            "account erasures started", 60 * MINUTE, lambda: c.identity.deletion().start_due()
        ),
    ]


def main() -> None:
    cfg = get_settings()
    cfg.assert_safe_for_environment()
    container = build_container(cfg)
    jobs = periodic_jobs(container)
    running = True

    def _stop(*_args: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)  # Cloud Run sends SIGTERM before stopping
    signal.signal(signal.SIGINT, _stop)  # Ctrl+C locally

    print(
        f"[worker] started (env={cfg.app_env}); relaying ops.outbox every {POLL_INTERVAL_SECONDS}s"
        f" + {len(jobs)} periodic jobs; database: {database_label(cfg.database_url)}",
        flush=True,  # unbuffered: without it `docker compose logs worker` stays empty
    )
    try:
        while running:
            now = time.monotonic()
            for job in jobs:
                job.tick(now)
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
