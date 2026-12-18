"""Worker heartbeat (S3): "is the worker running?" for the admin dashboard.

Every 30 s the loop writes "still here" to ``ops.worker_heartbeats``. The beat is a
periodic job in the same loop as the relay, so a loop that hangs also stops beating. Admins
see how long ago the last running worker beat (``/admin/v1/kpis``); none means stopped.
"""

from __future__ import annotations

import os
import socket
from typing import TYPE_CHECKING

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

BEAT_SECONDS = 30.0
KEEP_DAYS = 7  # rows of workers that are long gone are deleted after this


def worker_id() -> str:
    """One per running process: the container's host name and the process id."""
    return f"{socket.gethostname()}:{os.getpid()}"


class Heartbeat:
    def __init__(self, session_factory: sessionmaker[Session], wid: str | None = None) -> None:
        self._sf = session_factory
        self.worker_id = wid or worker_id()

    def beat(self) -> None:
        with self._sf() as s, s.begin():
            s.execute(
                text(
                    "INSERT INTO ops.worker_heartbeats (worker_id, started_at, beat_at) "
                    "VALUES (:w, now(), now()) "
                    "ON CONFLICT (worker_id) DO UPDATE SET beat_at = now(), stopped_at = NULL"
                ),
                {"w": self.worker_id},
            )

    def stop(self) -> None:
        """A clean stop (deploy, Ctrl+C) says so at once instead of going quiet."""
        with self._sf() as s, s.begin():
            s.execute(
                text("UPDATE ops.worker_heartbeats SET stopped_at = now() WHERE worker_id = :w"),
                {"w": self.worker_id},
            )

    def prune(self) -> int:
        with self._sf() as s, s.begin():
            result = s.execute(
                text(
                    "DELETE FROM ops.worker_heartbeats "
                    "WHERE beat_at < now() - make_interval(days => :d)"
                ),
                {"d": KEEP_DAYS},
            )
        return int(getattr(result, "rowcount", 0) or 0)
