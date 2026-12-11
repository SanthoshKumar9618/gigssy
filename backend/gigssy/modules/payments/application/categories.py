"""Admin-managed categories (owner, 11 Dec 2026). Lives next to the price book on purpose.

A category is only useful once it has prices: a gig in an unpriced category can be posted
and accepted, and then the worker is stuck at "pay to unlock" with ``PRICE_NOT_SET``. So a
new category is created TOGETHER with its three prices (unlock, boost URGENT, boost WIDE) in
one transaction, and the public list (``GET /v1/meta``) shows only active categories that
have an unlock price in force.

Rules:
* admin role only (checked at the API); every change in the audit log with a reason;
* code: 2-32 lower-case letters or ``_``, never changed after creation (gigs, skills and the
  price book point at it); a category is never deleted, only turned off;
* turning a category off hides it from the app and stops NEW gigs in it; gigs already posted
  run on (their applicants already paid or may pay);
* ``other`` can't be turned off: it is the fallback for anything not listed;
* prices: same ₹1 .. ₹1,000 bounds as the price book; later price changes go through
  ``/admin/v1/prices`` like any other category.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol

from gigssy.modules.payments.application.pricing import MAX_PAISE, MIN_PAISE, InvalidPrice
from gigssy.shared.audit import AuditEntry
from gigssy.shared.kernel import Clock, Conflict, DomainError, NotFound

CODE_RE = re.compile(r"^[a-z_]{2,32}$")
FALLBACK_CATEGORY = "other"
# Launch prices (paise, GST included), used when the admin gives none.
DEFAULT_UNLOCK_POLICE, DEFAULT_UNLOCK = 4900, 2900
DEFAULT_BOOST_URGENT, DEFAULT_BOOST_WIDE = 4900, 2900


class InvalidCategory(DomainError):
    code = "INVALID_CATEGORY"
    http_status = 422


class CategoryExists(Conflict):
    code = "CATEGORY_EXISTS"


@dataclass(frozen=True)
class CategoryRow:
    code: str
    name: str
    requires_police_check: bool
    is_active: bool
    sort_order: int
    unlock_paise: int | None  # in force now; None = no price
    boost_urgent_paise: int | None
    boost_wide_paise: int | None
    open_jobs: int


class CategoryAdminStore(Protocol):
    def all(self, at: datetime) -> list[CategoryRow]: ...
    def get_for_update(self, code: str) -> dict[str, Any] | None: ...
    def insert(self, code: str, name: str, police: bool, sort_order: int) -> bool: ...
    def update(self, code: str, changes: dict[str, Any]) -> None: ...
    def name_taken(self, name: str, except_code: str | None) -> bool: ...
    def add_price(self, kind: str, code: str, paise: int, valid_from: datetime) -> None: ...


class CategoriesUnitOfWork(Protocol):
    @property
    def categories(self) -> CategoryAdminStore: ...
    @property
    def audit(self) -> Any: ...
    def __enter__(self) -> CategoriesUnitOfWork: ...
    def __exit__(self, *exc: object) -> None: ...
    def commit(self) -> None: ...


def _clean_name(raw: str) -> str:
    name = " ".join(raw.split())
    if not 2 <= len(name) <= 60:
        raise InvalidCategory("name must be 2 to 60 characters")
    return name


def _price(paise: int | None, default: int, label: str) -> int:
    value = default if paise is None else paise
    if not MIN_PAISE <= value <= MAX_PAISE:
        raise InvalidPrice(f"{label} must be between ₹1 and ₹1,000")
    return value


@dataclass
class ManageCategories:
    uow_factory: Callable[[], CategoriesUnitOfWork]
    clock: Clock

    def list(self) -> list[CategoryRow]:
        """Every category, active or not, with its prices in force now."""
        with self.uow_factory() as uow:
            return uow.categories.all(self.clock.now())

    def create(
        self,
        staff_id: uuid.UUID,
        code: str,
        name: str,
        requires_police_check: bool,
        reason: str,
        sort_order: int = 100,
        unlock_paise: int | None = None,
        boost_urgent_paise: int | None = None,
        boost_wide_paise: int | None = None,
        ip: str | None = None,
    ) -> CategoryRow:
        code = code.strip()
        if not CODE_RE.match(code):
            raise InvalidCategory("code must be 2 to 32 lower-case letters or _")
        name = _clean_name(name)
        prices = {
            "unlock": _price(
                unlock_paise,
                DEFAULT_UNLOCK_POLICE if requires_police_check else DEFAULT_UNLOCK,
                "unlock price",
            ),
            "boost_urgent": _price(boost_urgent_paise, DEFAULT_BOOST_URGENT, "URGENT boost"),
            "boost_wide": _price(boost_wide_paise, DEFAULT_BOOST_WIDE, "WIDE boost"),
        }
        now = self.clock.now()
        with self.uow_factory() as uow:
            if uow.categories.name_taken(name, None):
                raise CategoryExists(f"a category called {name!r} already exists")
            if not uow.categories.insert(code, name, requires_police_check, sort_order):
                raise CategoryExists(f"category code {code!r} already exists")
            for kind, paise in prices.items():
                uow.categories.add_price(kind, code, paise, now)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "category.create",
                    "category",
                    None,
                    {
                        "code": code,
                        "name": name,
                        "requires_police_check": requires_police_check,
                        "sort_order": sort_order,
                        "prices_paise": prices,
                        "reason": reason,
                    },
                    ip,
                )
            )
            uow.commit()
        return self._one(code)

    def update(
        self,
        staff_id: uuid.UUID,
        code: str,
        reason: str,
        name: str | None = None,
        requires_police_check: bool | None = None,
        is_active: bool | None = None,
        sort_order: int | None = None,
        ip: str | None = None,
    ) -> CategoryRow:
        with self.uow_factory() as uow:
            current = uow.categories.get_for_update(code)
            if current is None:
                raise NotFound("category")
            wanted: dict[str, Any] = {}
            if name is not None:
                clean = _clean_name(name)
                if uow.categories.name_taken(clean, code):
                    raise CategoryExists(f"a category called {clean!r} already exists")
                wanted["name"] = clean
            if requires_police_check is not None:
                wanted["requires_police_check"] = requires_police_check
            if is_active is not None:
                if not is_active and code == FALLBACK_CATEGORY:
                    raise InvalidCategory("'other' is the fallback category and stays on")
                wanted["is_active"] = is_active
            if sort_order is not None:
                wanted["sort_order"] = sort_order
            changes = {k: v for k, v in wanted.items() if current[k] != v}
            if not changes:
                raise InvalidCategory("nothing to change")
            uow.categories.update(code, changes)
            uow.audit.append(
                AuditEntry(
                    staff_id,
                    "staff",
                    "category.update",
                    "category",
                    None,
                    {
                        "code": code,
                        "before": {k: current[k] for k in changes},
                        "after": changes,
                        "reason": reason,
                    },
                    ip,
                )
            )
            uow.commit()
        return self._one(code)

    def _one(self, code: str) -> CategoryRow:
        row = next((c for c in self.list() if c.code == code), None)
        if row is None:  # can't happen right after a commit
            raise NotFound("category")
        return row
