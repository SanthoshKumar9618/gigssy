"""Database housekeeping run by the worker (doc 4 & doc 8).

Partition maintenance: ``chat.messages`` and ``ops.audit_log`` are partitioned by month. If
next month's partition is missing, rows fall into the DEFAULT partition. That still works,
but the default partition grows, old months can't be detached/archived cleanly, and later
you can't even create that month's partition while matching rows sit in DEFAULT. So we
create the NEXT 3 months' partitions, every day, idempotently: each month exists ~3 months
before its first row arrives.

The current month is never created here on purpose. If its rows already sit in DEFAULT
(e.g. November 2026, older than the schema's first partition), creating it fails, and fixing
that means moving rows out of the append-only ``ops.audit_log``, which its trigger forbids.
Those rows simply stay in DEFAULT.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING

from sqlalchemy import text

from gigssy.shared.observability import get_logger

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

logger = get_logger(__name__)

PARTITIONED_TABLES = ("chat.messages", "ops.audit_log")
MONTHS_AHEAD = 3


def month_starts(today: date, months_ahead: int) -> list[date]:
    """First day of this month and the next ``months_ahead`` months."""
    out: list[date] = []
    y, m = today.year, today.month
    for _ in range(months_ahead + 1):
        out.append(date(y, m, 1))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def partition_name(table: str, start: date) -> str:
    return f"{table}_{start.year:04d}_{start.month:02d}"


@dataclass
class PartitionMaintenance:
    session_factory: sessionmaker[Session]
    months_ahead: int = MONTHS_AHEAD

    def ensure(self, today: date) -> list[str]:
        """Create any missing monthly partitions. Returns the names it created."""
        created: list[str] = []
        starts = month_starts(today, self.months_ahead)[1:]  # future months only
        for table in PARTITIONED_TABLES:
            for start in starts:
                end = month_starts(start, 1)[1]
                name = partition_name(table, start)
                try:
                    # One transaction per partition: one failure can't block the others.
                    with self.session_factory.begin() as s:
                        exists = s.execute(
                            text("SELECT to_regclass(:n) IS NOT NULL"), {"n": name}
                        ).scalar_one()
                        if exists:
                            continue
                        # Names and dates come from code, never from input: safe to format.
                        s.execute(
                            text(
                                f"CREATE TABLE {name} PARTITION OF {table} "
                                f"FOR VALUES FROM ('{start.isoformat()}') TO ('{end.isoformat()}')"
                            )
                        )
                    created.append(name)
                except Exception:  # e.g. rows for that month already sit in DEFAULT
                    logger.exception("partition_create_failed", extra={"partition": name})
        return created
