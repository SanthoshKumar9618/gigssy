"""Admin-managed prices (B5): boost prices are set from the admin console,
not from code or migrations.

The price book is a timeline per (kind, category): each row is valid over
[valid_from, valid_to), and the DB's EXCLUDE constraint forbids overlaps. A change never
edits a price that was ever charged: it ENDS the current row at the start time and ADDS a
new row. So every past order still points at the price it was actually charged, and the
ledger + GST stay explainable for any date.

Rules:
* admin role only (checked at the API), every change in the audit log with a reason;
* starts now or later (never rewrites the past), at most 90 days ahead;
* ₹1 to ₹1,000 (the DB CHECK too);
* one scheduled (future) change at a time per kind and category: cancel it to replace it.
  Cancelling deletes that future row, which is safe because nothing was ever charged at it.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

from gigssy.shared.audit import AuditEntry
from gigssy.shared.kernel import Clock, Conflict, DomainError, NotFound

PRICE_KINDS = ("boost_urgent", "boost_wide")
MIN_PAISE, MAX_PAISE = 100, 100_000  # ₹1 .. ₹1,000 (doc 4 CHECK)
MAX_SCHEDULE_AHEAD = timedelta(days=90)
NOW_TOLERANCE = timedelta(minutes=1)  # "now" from the admin's clock vs ours


class InvalidPrice(DomainError):
    code = "INVALID_PRICE"


class PriceChangePending(Conflict):
    code = "PRICE_CHANGE_PENDING"


@dataclass(frozen=True)
class PriceRow:
    kind: str
    category: str
    amount_paise: int
    valid_from: datetime
    valid_to: datetime | None


class PriceAdminStore(Protocol):
    def categories(self) -> list[str]: ...
    def rows_for_update(self, kind: str, category: str) -> list[PriceRow]: ...
    def end_row(self, kind: str, category: str, valid_from: datetime, at: datetime) -> None: ...
    def insert_row(self, kind: str, category: str, paise: int, valid_from: datetime) -> None: ...
    def delete_row(self, kind: str, category: str, valid_from: datetime) -> None: ...
    def reopen_row(self, kind: str, category: str, valid_from: datetime) -> None: ...
    def listing(self, at: datetime) -> list[PriceRow]: ...


class PricingUnitOfWork(Protocol):
    @property
    def prices(self) -> PriceAdminStore: ...
    @property
    def audit(self) -> Any: ...
    def __enter__(self) -> PricingUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


def _covering(rows: list[PriceRow], at: datetime) -> PriceRow | None:
    for r in rows:
        if r.valid_from <= at and (r.valid_to is None or at < r.valid_to):
            return r
    return None


@dataclass(frozen=True)
class PriceChangeResult:
    kind: str
    categories: list[str]
    amount_paise: int
    starts_at: datetime


@dataclass
class ManagePrices:
    uow_factory: Callable[[], PricingUnitOfWork]
    clock: Clock

    # ------------------------------------------------------------ read
    def list(self) -> list[dict[str, Any]]:
        """Per kind and category: the price in force now and the next scheduled one."""
        now = self.clock.now()
        with self.uow_factory() as uow:
            rows = uow.prices.listing(now)
        out: dict[tuple[str, str], dict[str, Any]] = {}
        for r in rows:
            if r.kind not in PRICE_KINDS:
                continue  # contact fees, sold until 24 Dec 2026: kept for the old orders
            item = out.setdefault(
                (r.kind, r.category),
                {"kind": r.kind, "category": r.category, "current": None, "scheduled": None},
            )
            entry = {
                "amount_paise": r.amount_paise,
                "valid_from": r.valid_from,
                "valid_to": r.valid_to,
            }
            if r.valid_from <= now:
                item["current"] = entry
            elif item["scheduled"] is None:
                item["scheduled"] = entry
        return sorted(out.values(), key=lambda i: (i["kind"], i["category"]))

    # ------------------------------------------------------------ change
    def change(
        self,
        staff_id: uuid.UUID,
        kind: str,
        amount_paise: int,
        reason: str,
        category: str | None = None,
        starts_at: datetime | None = None,
        ip: str | None = None,
    ) -> PriceChangeResult:
        """New price for one category, or for every category when ``category`` is None.
        All-or-nothing: one transaction for the whole set."""
        now = self.clock.now()
        at = starts_at or now
        if kind not in PRICE_KINDS:
            raise InvalidPrice(f"kind must be one of {', '.join(PRICE_KINDS)}")
        if not MIN_PAISE <= amount_paise <= MAX_PAISE:
            raise InvalidPrice("price must be between ₹1 and ₹1,000")
        if at < now - NOW_TOLERANCE:
            raise InvalidPrice("a price change cannot start in the past")
        if at - now > MAX_SCHEDULE_AHEAD:
            raise InvalidPrice("schedule at most 90 days ahead")
        at = max(at, now)

        with self.uow_factory() as uow:
            known = uow.prices.categories()
            targets = known if category is None else [category]
            if category is not None and category not in known:
                raise NotFound("category")
            changes: list[dict[str, Any]] = []
            for cat in targets:
                rows = uow.prices.rows_for_update(kind, cat)  # locks this timeline
                if any(r.valid_from > now for r in rows):
                    raise PriceChangePending(
                        f"{kind}/{cat} already has a scheduled change; cancel it first"
                    )
                current = _covering(rows, at)
                if current is not None:
                    if current.amount_paise == amount_paise and category is not None:
                        raise InvalidPrice("that is already the price")
                    if current.amount_paise == amount_paise:
                        continue  # "all categories": skip the ones already at this price
                    uow.prices.end_row(kind, cat, current.valid_from, at)
                uow.prices.insert_row(kind, cat, amount_paise, at)
                changes.append(
                    {"category": cat, "old_paise": current.amount_paise if current else None}
                )
            if not changes:
                raise InvalidPrice("every category already has that price")
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "price.change",
                    "price_book",
                    None,
                    {
                        "kind": kind,
                        "new_paise": amount_paise,
                        "starts_at": at.isoformat(),
                        "reason": reason,
                        "changes": changes,
                    },
                    ip,
                )
            )
            uow.commit()
        return PriceChangeResult(kind, [c["category"] for c in changes], amount_paise, at)

    # ------------------------------------------------------------ cancel a scheduled change
    def cancel_scheduled(
        self,
        staff_id: uuid.UUID,
        kind: str,
        category: str,
        reason: str,
        ip: str | None = None,
    ) -> None:
        """Remove a change that has not started yet, and let the current price run on."""
        now = self.clock.now()
        with self.uow_factory() as uow:
            rows = uow.prices.rows_for_update(kind, category)
            future = [r for r in rows if r.valid_from > now]
            if not future:
                raise NotFound("scheduled price change")
            nxt = min(future, key=lambda r: r.valid_from)
            uow.prices.delete_row(kind, category, nxt.valid_from)
            current = _covering(rows, now)
            if current is not None and current.valid_to == nxt.valid_from:
                uow.prices.reopen_row(kind, category, current.valid_from)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "price.cancel_scheduled",
                    "price_book",
                    None,
                    {
                        "kind": kind,
                        "category": category,
                        "cancelled_paise": nxt.amount_paise,
                        "was_starting_at": nxt.valid_from.isoformat(),
                        "reason": reason,
                    },
                    ip,
                )
            )
            uow.commit()
