"""System health page (redesign 6.10): what this API can really measure, and nothing else.

There is no uptime or response-time history: nobody records one. Outside services are not called
from here (that would cost money and rate limit); the page says whether an account is set up and
when it was last used.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

WORKER_QUIET_SECONDS = 120  # it beats every 30 s


@dataclass(frozen=True)
class Health:
    database_ms: float
    schema_revision: str | None
    workers_running: int
    worker_last_seen_seconds: int | None
    outbox_waiting: int
    outbox_oldest_seconds: int
    dead_letters: int
    last_payment_message_at: datetime | None
    last_code_at: datetime | None
    last_push_at: datetime | None


_SQL = """
SELECT
  (SELECT version_num FROM public.alembic_version LIMIT 1) AS schema_revision,
  (SELECT count(*) FROM ops.worker_heartbeats WHERE stopped_at IS NULL
     AND beat_at > now() - make_interval(secs => :quiet)) AS workers_running,
  (SELECT floor(extract(epoch FROM now() - max(beat_at)))::int
     FROM ops.worker_heartbeats WHERE stopped_at IS NULL) AS worker_last_seen_seconds,
  (SELECT count(*) FROM ops.outbox WHERE published_at IS NULL) AS outbox_waiting,
  (SELECT COALESCE(floor(extract(epoch FROM now() - min(occurred_at))), 0)::int
     FROM ops.outbox WHERE published_at IS NULL) AS outbox_oldest_seconds,
  (SELECT count(*) FROM ops.dead_letters WHERE replayed_at IS NULL) AS dead_letters,
  (SELECT max(received_at) FROM payments.webhook_events WHERE signature_ok)
     AS last_payment_message_at,
  (SELECT max(created_at) FROM identity.otp_challenges) AS last_code_at,
  (SELECT max(pushed_at) FROM notify.inbox) AS last_push_at
"""


def read_health(session_factory: sessionmaker[Session]) -> Health:
    with session_factory() as s:
        s.execute(text("SELECT 1"))  # opens the connection, so only the round trip is timed
        t0 = time.perf_counter()
        s.execute(text("SELECT 1"))
        ms = (time.perf_counter() - t0) * 1000
        row = s.execute(text(_SQL), {"quiet": WORKER_QUIET_SECONDS}).mappings().one()
    return Health(database_ms=round(ms, 1), **row)
