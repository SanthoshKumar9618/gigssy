"""Worker process entrypoint (CMD: python -m gigssy.workers).

Every second it relays ``ops.outbox`` to event handlers (doc 8). Example: a reviewer approves
a KYC -> Trust writes ``KycDecided`` -> this loop delivers it -> Identity sets the badge.

It also runs periodic jobs (doc 8 "singleton cron"); each runs once at startup, then on its
interval:

* BR-17 job expiry sweep: every 5 minutes
* gigs that were for invited people first become public ("new gig near you"): every minute
* "a gig you saved starts within 2 hours" (SavedGigSoon): every 5 minutes
* monthly partitions for chat.messages / ops.audit_log: daily
* KYC file retention purge (decision + 30 days): daily
* payment reconciliation (orders unpaid after 15 min; expire after 24 h): every 15 minutes
* refunds: approved refunds go to the gateway every minute (5 failures -> admin queue);
  refunds the gateway only accepted are looked up again every 15 minutes
* worker plan: "ends in 3 days" reminders (PlanEndingSoon), people without auto-pay: hourly
* ledger balance check (debits = credits per transaction): daily; logs an error if not 0
* timed suspensions that ran out are lifted (user reinstated): every 5 minutes
* police clearances past valid_until expire (badge -> 'expired'): daily
* DPDP: accounts past the 7-day undo window start erasure (AccountErasureDue): hourly
* retention (S5): old delivered events, handled-event marks, idempotency keys, one-time
  codes, expired sessions and read inbox items are deleted in batches: daily

Several worker instances may run these at once safely: the expiry sweep re-checks each job
under a row lock, partition creation checks "exists" first, and the purge uses
``FOR UPDATE SKIP LOCKED``.
"""

from __future__ import annotations

import os
import signal
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from gigssy.composition import Container, build_container
from gigssy.config import get_settings, positive_int
from gigssy.shared.db import database_label, worker_pool
from gigssy.shared.observability import configure_logging, get_logger, init_error_tracking
from gigssy.workers.heartbeat import BEAT_SECONDS, Heartbeat
from gigssy.workers.relay import RELAY_THREADS
from gigssy.workers.retention import Retention
from gigssy.workers.schema_gate import SchemaBehind, wait_for_schema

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
                logger.info(f"[worker] {self.name}: {result}", extra={"job": self.name})
        except Exception:  # log and retry on the next interval; never crash the loop
            logger.exception("periodic_job_failed", extra={"job": self.name})


def periodic_jobs(c: Container) -> list[PeriodicJob]:
    return [
        PeriodicJob("expired unfilled jobs (BR-17)", 5 * MINUTE, lambda: c.jobs.expire_due()()),
        PeriodicJob(
            "forgotten gigs marked done", 15 * MINUTE, lambda: c.jobs.complete_forgotten()()
        ),
        PeriodicJob("gigs opened to everyone", MINUTE, lambda: c.jobs.announce_due()()),
        PeriodicJob("hired people reminded", 5 * MINUTE, c.jobs.remind_hired),
        PeriodicJob("saved gig reminders queued", 5 * MINUTE, c.jobs.remind_saved),
        PeriodicJob(
            "created partitions", DAY, lambda: c.partitions.ensure(datetime.now(UTC).date())
        ),
        PeriodicJob("purged KYC files (retention)", DAY, c.media.purge_expired),
        PeriodicJob("payment reconciliation", 15 * MINUTE, lambda: c.payments.reconcile()()),
        PeriodicJob(
            "people told (announcements)",
            MINUTE,
            lambda: c.notifications.staff_messages().send_due(),
        ),
        PeriodicJob("own reminders sent", MINUTE, lambda: c.notifications.reminders().send_due()),
        PeriodicJob("refunds sent to gateway", MINUTE, lambda: c.payments.process_refunds()()),
        PeriodicJob(
            "pending refunds checked", 15 * MINUTE, lambda: c.payments.check_pending_refunds()()
        ),
        PeriodicJob(
            "plan ending reminders queued", 60 * MINUTE, lambda: c.payments.plan_reminders()()
        ),
        PeriodicJob("UNBALANCED ledger transactions", DAY, c.payments.check_ledger),
        PeriodicJob("suspensions ended", 5 * MINUTE, lambda: c.safety.expire_suspensions()()),
        *(
            [
                PeriodicJob(
                    "police clearances expired", DAY, lambda: c.trust.expire_police_clearances()()
                )
            ]
            if c.trust.police_checks  # off: nobody is told that something we don't use ran out
            else []
        ),
        PeriodicJob(
            "unfinished ID checks closed", 60 * MINUTE, lambda: c.trust.drop_abandoned_kyc()()
        ),
        PeriodicJob(
            "account erasures started", 60 * MINUTE, lambda: c.identity.deletion().start_due()
        ),
        PeriodicJob("old rows removed (retention)", DAY, Retention(c.identity.session_factory).run),
    ]


def main() -> None:
    cfg = get_settings()
    cfg.assert_safe_for_environment()
    configure_logging(cfg.log_format)
    init_error_tracking(cfg.sentry_dsn, cfg.app_env, release=cfg.release or None)
    threads = positive_int(os.environ, "RELAY_THREADS", RELAY_THREADS)
    container = build_container(cfg, db_pool_max=worker_pool(threads), relay_threads=threads)
    try:  # a deploy may start this before the API's pre-deploy migration has run
        wait_for_schema(container.identity.session_factory)
    except SchemaBehind as exc:
        container.dispose()
        raise SystemExit(f"[worker] stopped: schema still behind after 10 min: {exc}") from exc
    heartbeat = Heartbeat(container.identity.session_factory)
    jobs = [
        # First, so it runs at start-up; it is in the same loop, so a hang stops it too.
        PeriodicJob("heartbeat", BEAT_SECONDS, heartbeat.beat),
        PeriodicJob("old heartbeats removed", DAY, heartbeat.prune),
        *periodic_jobs(container),
    ]
    running = True

    def _stop(*_args: object) -> None:
        nonlocal running
        running = False

    signal.signal(signal.SIGTERM, _stop)  # Cloud Run sends SIGTERM before stopping
    signal.signal(signal.SIGINT, _stop)  # Ctrl+C locally

    logger.info(
        f"[worker] started (env={cfg.app_env}); relaying ops.outbox every {POLL_INTERVAL_SECONDS}s"
        f" + {len(jobs)} periodic jobs; database: {database_label(cfg.database_url)}",
        extra={"worker_id": heartbeat.worker_id},
    )
    try:
        while running:
            now = time.monotonic()
            for job in jobs:
                job.tick(now)
            started = 0
            try:
                started = container.relay.pump()  # starts events on free threads, never waits
                if started:
                    logger.info(f"[worker] started {started} event(s)", extra={"events": started})
            except Exception:  # DB blip: log and retry next tick, never crash the loop
                logger.exception("outbox_relay_failed")
            if not started:  # busy: claim again at once; idle: wait a second
                time.sleep(POLL_INTERVAL_SECONDS)
    finally:
        container.relay.close(wait=True)  # let running handlers finish (deploy, Ctrl+C)
        try:
            heartbeat.stop()
        except Exception:  # database gone: admins see the beat go quiet instead
            logger.exception("heartbeat_stop_failed")
        container.dispose()
        logger.info("[worker] stopped")


if __name__ == "__main__":
    main()
