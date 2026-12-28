"""Calendar months in India, for the Money page (jobs: gig pay; payments: fees)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

IST = ZoneInfo("Asia/Kolkata")
MONTH_PATTERN = r"^20\d\d-(0[1-9]|1[0-2])$"


@dataclass(frozen=True)
class Month:
    label: str  # "2026-12"
    start: datetime
    end: datetime  # the first moment after it


def month_of(at: datetime) -> str:
    return at.astimezone(IST).strftime("%Y-%m")


def month(label: str | None, now: datetime) -> Month:
    """``None`` = the month it is now. ``label`` has been checked against MONTH_PATTERN."""
    label = label or month_of(now)
    year, number = int(label[:4]), int(label[5:])
    after = (year + 1, 1) if number == 12 else (year, number + 1)
    return Month(
        label, datetime(year, number, 1, tzinfo=IST), datetime(after[0], after[1], 1, tzinfo=IST)
    )
