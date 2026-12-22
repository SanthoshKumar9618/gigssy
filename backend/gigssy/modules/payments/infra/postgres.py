"""Postgres adapters for Payments (doc 4: payments.*).

The unique keys in the schema ARE the idempotency design (doc 8):
* ``webhook_events (gateway, event_id)``: the same webhook delivered twice is stored once;
* ``payments.gateway_payment_id``: the same payment via webhook AND reconciliation counts once;
* ``unlocks.application_id``: at most one unlock per application, ever;
* ``orders_one_live_unlock``: one live (created/paid) unlock order per application;
* ``orders (user_id, idempotency_key)``: a double tap on "Pay" returns the same order.
Inserts use ``ON CONFLICT DO NOTHING RETURNING``, so "already there" is a normal answer.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.modules.payments.application.categories import CategoryRow
from gigssy.modules.payments.application.plan import AccessRow, PlanSettings
from gigssy.modules.payments.application.pricing import PriceRow
from gigssy.modules.payments.domain.models import LedgerLine
from gigssy.shared.audit import SqlAuditLog
from gigssy.shared.kernel import Money
from gigssy.shared.sql_outbox import SqlOutbox

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker


@dataclass(frozen=True)
class OrderRow:
    id: uuid.UUID
    user_id: uuid.UUID
    application_id: uuid.UUID | None
    amount_paise: int
    gateway: str
    gateway_order_id: str | None
    status: str
    created_at: datetime
    paid_at: datetime | None
    kind: str = "unlock"
    job_id: uuid.UUID | None = None
    boost_tier: str | None = None
    tax_paise: int | None = None  # exact GST inside the amount (plan months); None = 18% incl.
    period_days: int | None = None  # plan months: days of access bought


_ORDER_COLS = (
    "id, user_id, application_id, amount_paise, gateway, gateway_order_id, status, "
    "created_at, paid_at, kind, job_id, boost_tier, tax_paise, period_days"
)


def _order(r: Any) -> OrderRow:
    return OrderRow(
        r["id"],
        r["user_id"],
        r["application_id"],
        int(r["amount_paise"]),
        r["gateway"],
        r["gateway_order_id"],
        r["status"],
        r["created_at"],
        r["paid_at"],
        r["kind"],
        r["job_id"],
        r["boost_tier"],
        None if r["tax_paise"] is None else int(r["tax_paise"]),
        None if r["period_days"] is None else int(r["period_days"]),
    )


@dataclass
class SqlPriceBook:
    """The price in force at a moment (doc 4: ranges never overlap, by an EXCLUDE constraint)."""

    session_factory: sessionmaker[Session]

    def current(self, kind: str, category: str, at: datetime) -> Money | None:
        with self.session_factory() as s:
            paise = s.execute(
                text(
                    """
                    SELECT amount_paise FROM payments.price_book
                    WHERE kind = :kind AND category_code = :cat
                      AND valid_from <= :at AND (valid_to IS NULL OR valid_to > :at)
                    """
                ),
                {"kind": kind, "cat": category, "at": at},
            ).scalar_one_or_none()
        return None if paise is None else Money(int(paise))


_PRICE_NOW = """
    (SELECT p.amount_paise FROM payments.price_book p
     WHERE p.kind = '{kind}' AND p.category_code = c.code
       AND p.valid_from <= :at AND (p.valid_to IS NULL OR p.valid_to > :at))
"""


@dataclass
class SqlCatalog:
    """Public category list for ``GET /v1/meta``: active categories that have an unlock price
    in force, in the admin's order, with that price (so the app shows what will be charged)."""

    session_factory: sessionmaker[Session]

    def public_categories(self, at: datetime) -> list[dict[str, Any]]:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    f"""
                    SELECT code, name, requires_police_check, unlock_paise FROM (
                        SELECT c.code, c.name, c.requires_police_check, c.sort_order,
                               {_PRICE_NOW.format(kind="unlock")} AS unlock_paise
                        FROM kernel.categories c WHERE c.is_active
                    ) x
                    WHERE unlock_paise IS NOT NULL
                    ORDER BY sort_order, name
                    """
                ),
                {"at": at},
            ).mappings()
            return [
                {
                    "code": r["code"],
                    "name": r["name"],
                    "requires_police_check": bool(r["requires_police_check"]),
                    "unlock_paise": int(r["unlock_paise"]),
                }
                for r in rows
            ]


class SqlCategoryAdmin:
    """``CategoryAdminStore``: kernel.categories + their first prices, on the UoW's session."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def all(self, at: datetime) -> list[CategoryRow]:
        rows = self._s.execute(
            text(
                f"""
                SELECT c.code, c.name, c.requires_police_check, c.is_active, c.sort_order,
                       {_PRICE_NOW.format(kind="unlock")} AS unlock_paise,
                       {_PRICE_NOW.format(kind="boost_urgent")} AS urgent_paise,
                       {_PRICE_NOW.format(kind="boost_wide")} AS wide_paise,
                       (SELECT count(*) FROM jobs.jobs j WHERE j.category_code = c.code
                          AND j.status IN ('open', 'filled', 'in_progress')) AS open_jobs
                FROM kernel.categories c
                ORDER BY c.sort_order, c.name
                """
            ),
            {"at": at},
        ).mappings()

        def opt(v: Any) -> int | None:
            return None if v is None else int(v)

        return [
            CategoryRow(
                r["code"],
                r["name"],
                bool(r["requires_police_check"]),
                bool(r["is_active"]),
                int(r["sort_order"]),
                opt(r["unlock_paise"]),
                opt(r["urgent_paise"]),
                opt(r["wide_paise"]),
                int(r["open_jobs"]),
            )
            for r in rows
        ]

    def get_for_update(self, code: str) -> dict[str, Any] | None:
        r = (
            self._s.execute(
                text(
                    "SELECT code, name, requires_police_check, is_active, sort_order "
                    "FROM kernel.categories WHERE code = :c FOR UPDATE"
                ),
                {"c": code},
            )
            .mappings()
            .first()
        )
        return dict(r) if r else None

    def insert(self, code: str, name: str, police: bool, sort_order: int) -> bool:
        row = self._s.execute(
            text(
                "INSERT INTO kernel.categories (code, name, requires_police_check, sort_order) "
                "VALUES (:c, :n, :p, :o) ON CONFLICT (code) DO NOTHING RETURNING code"
            ),
            {"c": code, "n": name, "p": police, "o": sort_order},
        ).first()
        return row is not None

    _UPDATABLE = ("name", "requires_police_check", "is_active", "sort_order")

    def update(self, code: str, changes: dict[str, Any]) -> None:
        cols = [k for k in self._UPDATABLE if k in changes]  # names from this list only
        if not cols:
            return
        self._s.execute(
            text(
                f"UPDATE kernel.categories SET {', '.join(f'{k} = :{k}' for k in cols)} "
                "WHERE code = :code"
            ),
            {"code": code, **{k: changes[k] for k in cols}},
        )

    def name_taken(self, name: str, except_code: str | None) -> bool:
        return (
            self._s.execute(
                text(
                    "SELECT 1 FROM kernel.categories WHERE lower(name) = lower(:n) "
                    "AND code IS DISTINCT FROM :c"
                ),
                {"n": name, "c": except_code},
            ).first()
            is not None
        )

    def add_price(self, kind: str, code: str, paise: int, valid_from: datetime) -> None:
        self._s.execute(
            text(
                "INSERT INTO payments.price_book (kind, category_code, amount_paise, valid_from) "
                "VALUES (:k, :c, :p, :f)"
            ),
            {"k": kind, "c": code, "p": paise, "f": valid_from},
        )


class SqlPriceAdmin:
    """``PriceAdminStore``: the price-book timeline, on the unit of work's session."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def categories(self) -> list[str]:
        return list(
            self._s.execute(text("SELECT code FROM kernel.categories ORDER BY code")).scalars()
        )

    def rows_for_update(self, kind: str, category: str) -> list[PriceRow]:
        rows = self._s.execute(
            text(
                "SELECT kind, category_code, amount_paise, valid_from, valid_to "
                "FROM payments.price_book WHERE kind = :k AND category_code = :c "
                "ORDER BY valid_from FOR UPDATE"
            ),
            {"k": kind, "c": category},
        ).all()
        return [PriceRow(r[0], r[1], int(r[2]), r[3], r[4]) for r in rows]

    def end_row(self, kind: str, category: str, valid_from: datetime, at: datetime) -> None:
        self._s.execute(
            text(
                "UPDATE payments.price_book SET valid_to = :at "
                "WHERE kind = :k AND category_code = :c AND valid_from = :f"
            ),
            {"k": kind, "c": category, "f": valid_from, "at": at},
        )

    def insert_row(self, kind: str, category: str, paise: int, valid_from: datetime) -> None:
        self._s.execute(
            text(
                "INSERT INTO payments.price_book (kind, category_code, amount_paise, valid_from) "
                "VALUES (:k, :c, :p, :f)"
            ),
            {"k": kind, "c": category, "p": paise, "f": valid_from},
        )

    def delete_row(self, kind: str, category: str, valid_from: datetime) -> None:
        self._s.execute(
            text(
                "DELETE FROM payments.price_book "
                "WHERE kind = :k AND category_code = :c AND valid_from = :f AND valid_from > now()"
            ),
            {"k": kind, "c": category, "f": valid_from},
        )

    def reopen_row(self, kind: str, category: str, valid_from: datetime) -> None:
        self._s.execute(
            text(
                "UPDATE payments.price_book SET valid_to = NULL "
                "WHERE kind = :k AND category_code = :c AND valid_from = :f"
            ),
            {"k": kind, "c": category, "f": valid_from},
        )

    def listing(self, at: datetime) -> list[PriceRow]:
        """Rows in force at ``at`` or starting later (history stays in the table)."""
        rows = self._s.execute(
            text(
                "SELECT kind, category_code, amount_paise, valid_from, valid_to "
                "FROM payments.price_book WHERE valid_to IS NULL OR valid_to > :at "
                "ORDER BY kind, category_code, valid_from"
            ),
            {"at": at},
        ).all()
        return [PriceRow(r[0], r[1], int(r[2]), r[3], r[4]) for r in rows]


class SqlPayments:
    """All payments.* reads/writes on ONE session (the unit of work's transaction)."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def _one(self, sql: str, params: dict[str, Any]) -> Any:
        return self._s.execute(text(sql), params).mappings().first()

    # ------------------------------------------------------------ orders
    def live_unlock_order(self, application_id: uuid.UUID) -> OrderRow | None:
        r = self._one(
            f"SELECT {_ORDER_COLS} FROM payments.orders WHERE application_id = :a "
            "AND kind = 'unlock' AND status IN ('created', 'paid')",
            {"a": application_id},
        )
        return _order(r) if r else None

    def order_by_key(self, user_id: uuid.UUID, key: str) -> OrderRow | None:
        r = self._one(
            f"SELECT {_ORDER_COLS} FROM payments.orders "
            "WHERE user_id = :u AND idempotency_key = :k",
            {"u": user_id, "k": key},
        )
        return _order(r) if r else None

    def order(self, order_id: uuid.UUID) -> OrderRow | None:
        r = self._one(f"SELECT {_ORDER_COLS} FROM payments.orders WHERE id = :id", {"id": order_id})
        return _order(r) if r else None

    def order_for_update(self, gateway: str, gateway_order_id: str) -> OrderRow | None:
        r = self._one(
            f"SELECT {_ORDER_COLS} FROM payments.orders "
            "WHERE gateway = :g AND gateway_order_id = :go FOR UPDATE",
            {"g": gateway, "go": gateway_order_id},
        )
        return _order(r) if r else None

    def insert_unlock_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        amount_paise: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
    ) -> None:
        self._s.execute(
            text(
                """
                INSERT INTO payments.orders
                    (id, user_id, kind, application_id, amount_paise, gateway, gateway_order_id,
                     idempotency_key)
                VALUES (:id, :u, 'unlock', :a, :amt, :g, :go, :k)
                ON CONFLICT DO NOTHING  -- lost a double-tap race: the other order stands
                """
            ),
            {
                "id": order_id,
                "u": user_id,
                "a": application_id,
                "amt": amount_paise,
                "g": gateway,
                "go": gateway_order_id,
                "k": idempotency_key,
            },
        )

    # ------------------------------------------------------------ boosts (B5, BR-18)
    def live_boost_order(self, job_id: uuid.UUID, tier: str) -> OrderRow | None:
        """The newest unpaid-or-paid boost order for this job and tier."""
        r = self._one(
            f"SELECT {_ORDER_COLS} FROM payments.orders WHERE job_id = :j AND boost_tier = :t "
            "AND kind = 'boost' AND status IN ('created', 'paid') "
            "ORDER BY created_at DESC LIMIT 1",
            {"j": job_id, "t": tier},
        )
        return _order(r) if r else None

    def active_boost(self, job_id: uuid.UUID, tier: str, at: datetime) -> bool:
        return bool(
            self._s.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM payments.boosts b "
                    "JOIN payments.orders o ON o.id = b.order_id "
                    "WHERE b.job_id = :j AND b.tier = :t AND b.ends_at > :at "
                    "AND o.status = 'paid')"
                ),
                {"j": job_id, "t": tier, "at": at},
            ).scalar_one()
        )

    def active_boost_until(self, job_id: uuid.UUID, tier: str, at: datetime) -> datetime | None:
        until: datetime | None = self._s.execute(
            text(
                "SELECT max(b.ends_at) FROM payments.boosts b "
                "JOIN payments.orders o ON o.id = b.order_id "
                "WHERE b.job_id = :j AND b.tier = :t AND b.ends_at > :at AND o.status = 'paid'"
            ),
            {"j": job_id, "t": tier, "at": at},
        ).scalar_one()
        return until

    def insert_boost_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        job_id: uuid.UUID,
        tier: str,
        amount_paise: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
    ) -> None:
        self._s.execute(
            text(
                """
                INSERT INTO payments.orders
                    (id, user_id, kind, job_id, boost_tier, amount_paise, gateway,
                     gateway_order_id, idempotency_key)
                VALUES (:id, :u, 'boost', :j, :t, :amt, :g, :go, :k)
                ON CONFLICT DO NOTHING  -- lost a double-tap race (orders_one_live_boost)
                """
            ),
            {
                "id": order_id,
                "u": user_id,
                "j": job_id,
                "t": tier,
                "amt": amount_paise,
                "g": gateway,
                "go": gateway_order_id,
                "k": idempotency_key,
            },
        )

    def insert_boost(
        self,
        boost_id: uuid.UUID,
        job_id: uuid.UUID,
        order_id: uuid.UUID,
        tier: str,
        starts_at: datetime,
        ends_at: datetime,
    ) -> bool:
        result = self._s.execute(
            text(
                """
                INSERT INTO payments.boosts (id, job_id, order_id, tier, starts_at, ends_at)
                VALUES (:id, :j, :o, :t, :s, :e)
                ON CONFLICT (order_id) DO NOTHING
                """
            ),
            {"id": boost_id, "j": job_id, "o": order_id, "t": tier, "s": starts_at, "e": ends_at},
        )
        return bool(getattr(result, "rowcount", 0))

    def mark_paid(self, order_id: uuid.UUID, at: datetime) -> None:
        self._s.execute(
            text("UPDATE payments.orders SET status = 'paid', paid_at = :at WHERE id = :id"),
            {"id": order_id, "at": at},
        )

    def mark_failed(self, order_id: uuid.UUID) -> None:
        """A capture that can't pay for this order (wrong amount): close it, so reconciliation
        stops retrying it and a new order can be made."""
        self._s.execute(
            text("UPDATE payments.orders SET status = 'failed' WHERE id = :id"),
            {"id": order_id},
        )

    def expire(self, order_id: uuid.UUID) -> None:
        self._s.execute(
            text(
                "UPDATE payments.orders SET status = 'expired' "
                "WHERE id = :id AND status = 'created'"
            ),
            {"id": order_id},
        )

    def stale_created_orders(
        self,
        older_than: datetime,
        limit: int,
        after: tuple[datetime, uuid.UUID] | None = None,
    ) -> list[OrderRow]:
        """Oldest first, one page. ``after`` = the last (created_at, id) of the page before
        (keyset paging: orders still waiting can't hide the ones behind them)."""
        where = "status = 'created' AND created_at < :t"
        params: dict[str, Any] = {"t": older_than, "n": limit}
        if after is not None:
            where += " AND (created_at, id) > (:after_at, :after_id)"
            params.update(after_at=after[0], after_id=after[1])
        rows = self._s.execute(
            text(
                f"SELECT {_ORDER_COLS} FROM payments.orders "
                f"WHERE {where} ORDER BY created_at, id LIMIT :n"
            ),
            params,
        ).mappings()
        return [_order(r) for r in rows]

    # ------------------------------------------------------------ webhooks / payments / unlocks
    def record_webhook(
        self,
        event_uuid: uuid.UUID,
        gateway: str,
        event_id: str,
        event_type: str,
        signature_ok: bool,
        payload: dict[str, Any],
        error: str | None = None,
    ) -> bool:
        """False = this (gateway, event_id) was already received: a duplicate delivery."""
        row = self._one(
            """
            INSERT INTO payments.webhook_events
                (id, gateway, event_id, event_type, signature_ok, payload, error, processed_at)
            VALUES (:id, :g, :e, :t, :ok, CAST(:p AS jsonb), :err,
                    CASE WHEN :ok THEN now() END)
            ON CONFLICT (gateway, event_id) DO NOTHING
            RETURNING id
            """,
            {
                "id": event_uuid,
                "g": gateway,
                "e": event_id,
                "t": event_type,
                "ok": signature_ok,
                "p": json.dumps(payload, default=str),
                "err": error,
            },
        )
        return row is not None

    def note_webhook_error(self, gateway: str, event_id: str, error: str) -> None:
        self._s.execute(
            text(
                "UPDATE payments.webhook_events SET error = :err "
                "WHERE gateway = :g AND event_id = :e"
            ),
            {"g": gateway, "e": event_id, "err": error[:500]},
        )

    def insert_payment(
        self,
        payment_id: uuid.UUID,
        order_id: uuid.UUID,
        gateway_payment_id: str,
        amount_paise: int,
        at: datetime,
    ) -> bool:
        """False = this gateway payment was already recorded (webhook vs reconciliation)."""
        row = self._one(
            """
            INSERT INTO payments.payments
                (id, order_id, gateway_payment_id, amount_paise, status, captured_at)
            VALUES (:id, :o, :gp, :amt, 'captured', :at)
            ON CONFLICT (gateway_payment_id) DO NOTHING
            RETURNING id
            """,
            {
                "id": payment_id,
                "o": order_id,
                "gp": gateway_payment_id,
                "amt": amount_paise,
                "at": at,
            },
        )
        return row is not None

    def insert_unlock(
        self,
        unlock_id: uuid.UUID,
        application_id: uuid.UUID,
        order_id: uuid.UUID,
        freelancer_id: uuid.UUID,
        job_id: uuid.UUID,
    ) -> bool:
        row = self._one(
            """
            INSERT INTO payments.unlocks (id, application_id, order_id, freelancer_id, job_id)
            VALUES (:id, :a, :o, :f, :j)
            ON CONFLICT (application_id) DO NOTHING
            RETURNING id
            """,
            {"id": unlock_id, "a": application_id, "o": order_id, "f": freelancer_id, "j": job_id},
        )
        return row is not None

    def is_unlocked(self, application_id: uuid.UUID) -> bool:
        return (
            self._one(
                "SELECT 1 AS x FROM payments.unlocks WHERE application_id = :a",
                {"a": application_id},
            )
            is not None
        )

    def add_ledger(self, lines: list[LedgerLine]) -> None:
        self._s.execute(
            text(
                """
                INSERT INTO payments.ledger_entries (txn_id, order_id, account, direction,
                                                     amount_paise)
                VALUES (:txn, :order_id, :account, :direction, :amount)
                """
            ),
            [
                {
                    "txn": line.txn_id,
                    "order_id": line.order_id,
                    "account": line.account,
                    "direction": line.direction,
                    "amount": line.amount_paise,
                }
                for line in lines
            ],
        )


@dataclass(frozen=True)
class ReferralRow:
    referee_id: uuid.UUID
    referrer_id: uuid.UUID
    code: str
    qualified_at: datetime | None


class SqlReferrals:
    """F5.5 referral codes and free-unlock credits, on the unit of work's session."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def _one(self, sql: str, params: dict[str, Any]) -> Any:
        return self._s.execute(text(sql), params).mappings().first()

    def code_of(self, user_id: uuid.UUID) -> str | None:
        r = self._one("SELECT code FROM payments.referral_codes WHERE user_id = :u", {"u": user_id})
        return str(r["code"]) if r else None

    def insert_code(self, user_id: uuid.UUID, code: str) -> bool:
        r = self._one(
            "INSERT INTO payments.referral_codes (user_id, code) VALUES (:u, :c) "
            "ON CONFLICT DO NOTHING RETURNING user_id",
            {"u": user_id, "c": code},
        )
        return r is not None

    def owner_of(self, code: str) -> uuid.UUID | None:
        r = self._one("SELECT user_id FROM payments.referral_codes WHERE code = :c", {"c": code})
        return r["user_id"] if r else None

    def referral_of(self, referee_id: uuid.UUID) -> ReferralRow | None:
        r = self._one(
            "SELECT referee_id, referrer_id, code, qualified_at FROM payments.referrals "
            "WHERE referee_id = :r",
            {"r": referee_id},
        )
        if r is None:
            return None
        return ReferralRow(r["referee_id"], r["referrer_id"], r["code"], r["qualified_at"])

    def insert_referral(self, referee_id: uuid.UUID, referrer_id: uuid.UUID, code: str) -> bool:
        r = self._one(
            "INSERT INTO payments.referrals (referee_id, referrer_id, code) VALUES (:e, :r, :c) "
            "ON CONFLICT DO NOTHING RETURNING referee_id",
            {"e": referee_id, "r": referrer_id, "c": code},
        )
        return r is not None

    def qualify(self, referee_id: uuid.UUID, at: datetime) -> uuid.UUID | None:
        """First finished gig: mark the referral counted. Returns the referrer, or None if
        there is no referral or it was already counted (so a redelivered event does nothing)."""
        r = self._one(
            "UPDATE payments.referrals SET qualified_at = :t "
            "WHERE referee_id = :e AND qualified_at IS NULL RETURNING referrer_id",
            {"e": referee_id, "t": at},
        )
        return r["referrer_id"] if r else None

    def grant_credit(self, user_id: uuid.UUID, referee_id: uuid.UUID, at: datetime) -> bool:
        r = self._one(
            "INSERT INTO payments.unlock_credits (id, user_id, referee_id, granted_at) "
            "VALUES (gen_random_uuid(), :u, :e, :t) ON CONFLICT DO NOTHING RETURNING id",
            {"u": user_id, "e": referee_id, "t": at},
        )
        return r is not None

    def counts(self, user_id: uuid.UUID) -> dict[str, int]:
        r = self._one(
            """
            SELECT
              (SELECT count(*) FROM payments.referrals WHERE referrer_id = :u) AS invited,
              (SELECT count(*) FROM payments.referrals
                WHERE referrer_id = :u AND qualified_at IS NOT NULL) AS qualified,
              (SELECT count(*) FROM payments.unlock_credits
                WHERE user_id = :u AND order_id IS NULL) AS available,
              (SELECT count(*) FROM payments.unlock_credits
                WHERE user_id = :u AND order_id IS NOT NULL) AS used
            """,
            {"u": user_id},
        )
        return {k: int(r[k]) for k in ("invited", "qualified", "available", "used")}

    def unused_credit_for_update(self, user_id: uuid.UUID) -> uuid.UUID | None:
        r = self._one(
            "SELECT id FROM payments.unlock_credits WHERE user_id = :u AND order_id IS NULL "
            "ORDER BY granted_at, id LIMIT 1 FOR UPDATE SKIP LOCKED",
            {"u": user_id},
        )
        return r["id"] if r else None

    def use_credit(self, credit_id: uuid.UUID, order_id: uuid.UUID, at: datetime) -> None:
        self._s.execute(
            text("UPDATE payments.unlock_credits SET order_id = :o, used_at = :t WHERE id = :id"),
            {"id": credit_id, "o": order_id, "t": at},
        )

    def insert_credit_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        amount_paise: int,
        credit_id: uuid.UUID,
        idempotency_key: str,
        at: datetime,
    ) -> bool:
        r = self._one(
            """
            INSERT INTO payments.orders
                (id, user_id, kind, application_id, amount_paise, gateway, gateway_order_id,
                 status, idempotency_key, paid_at)
            VALUES (:id, :u, 'unlock', :a, :amt, 'credit', :go, 'paid', :k, :t)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            {
                "id": order_id,
                "u": user_id,
                "a": application_id,
                "amt": amount_paise,
                "go": f"credit:{credit_id}",
                "k": idempotency_key,
                "t": at,
            },
        )
        return r is not None

    def give_back_credit(self, application_id: uuid.UUID) -> bool:
        """BR-12 for a free unlock: the gig was cancelled after the unlock, so the credit is
        returned (there is no money to refund). The order turns 'refunded'; idempotent."""
        r = self._one(
            "UPDATE payments.orders SET status = 'refunded' WHERE application_id = :a "
            "AND kind = 'unlock' AND gateway = 'credit' AND status = 'paid' RETURNING id",
            {"a": application_id},
        )
        if r is None:
            return False
        self._s.execute(
            text(
                "UPDATE payments.unlock_credits SET order_id = NULL, used_at = NULL "
                "WHERE order_id = :o"
            ),
            {"o": r["id"]},
        )
        return True


@dataclass(frozen=True)
class RefundRow:
    id: uuid.UUID
    payment_id: uuid.UUID
    order_id: uuid.UUID
    user_id: uuid.UUID  # who paid (gets the money back)
    application_id: uuid.UUID | None
    gateway: str
    gateway_payment_id: str
    amount_paise: int
    reason: str
    status: str
    source: str
    requested_by: uuid.UUID | None
    approved_by: uuid.UUID | None
    attempts: int
    last_error: str | None
    created_at: datetime


_REFUND_SELECT = """
    SELECT r.id, r.payment_id, p.order_id, o.user_id, o.application_id, o.gateway,
           p.gateway_payment_id, r.amount_paise, r.reason, r.status, r.source, r.requested_by,
           r.approved_by, r.attempts, r.last_error, r.created_at
    FROM payments.refunds r
    JOIN payments.payments p ON p.id = r.payment_id
    JOIN payments.orders o ON o.id = p.order_id
"""


def _refund(r: Any) -> RefundRow:
    return RefundRow(
        r["id"],
        r["payment_id"],
        r["order_id"],
        r["user_id"],
        r["application_id"],
        r["gateway"],
        r["gateway_payment_id"],
        int(r["amount_paise"]),
        r["reason"],
        r["status"],
        r["source"],
        r["requested_by"],
        r["approved_by"],
        int(r["attempts"]),
        r["last_error"],
        r["created_at"],
    )


@dataclass(frozen=True)
class CapturedRow:
    payment_id: uuid.UUID
    order_id: uuid.UUID
    amount_paise: int
    refunded_paise: int  # requested + approved + processed refunds (not rejected/failed)


class SqlRefunds:
    """payments.refunds on the unit of work's session."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def _one(self, sql: str, params: dict[str, Any]) -> Any:
        return self._s.execute(text(sql), params).mappings().first()

    def captured_for_application(self, application_id: uuid.UUID) -> CapturedRow | None:
        # The payment of the order that bought the unlock: an application may also hold a
        # surplus payment (late capture on an old order) that is refunded on its own.
        return self._captured(
            "o.id = (SELECT u.order_id FROM payments.unlocks u WHERE u.application_id = :k)",
            application_id,
        )

    def captured_for_order(self, order_id: uuid.UUID) -> CapturedRow | None:
        return self._captured("o.id = :k", order_id)

    def captured_for_update(self, payment_id: uuid.UUID) -> CapturedRow | None:
        return self._captured("p.id = :k", payment_id, lock=True)

    def _captured(self, where: str, key: uuid.UUID, lock: bool = False) -> CapturedRow | None:
        r = self._one(
            f"""
            SELECT p.id, p.order_id, p.amount_paise,
                   COALESCE((SELECT sum(x.amount_paise) FROM payments.refunds x
                             WHERE x.payment_id = p.id
                               AND x.status IN ('requested','approved','processed')), 0) AS refunded
            FROM payments.payments p JOIN payments.orders o ON o.id = p.order_id
            WHERE {where} AND p.status IN ('captured', 'refunded')
            ORDER BY p.created_at LIMIT 1
            {"FOR UPDATE OF p" if lock else ""}
            """,
            {"k": key},
        )
        if r is None:
            return None
        return CapturedRow(r["id"], r["order_id"], int(r["amount_paise"]), int(r["refunded"]))

    def insert(
        self,
        refund_id: uuid.UUID,
        payment_id: uuid.UUID,
        amount_paise: int,
        reason: str,
        *,
        source: str,
        requested_by: uuid.UUID | None,
    ) -> bool:
        """System refunds start 'approved' (policy); manual ones start 'requested'.
        False = a system refund for this payment already exists (handler redelivery)."""
        row = self._one(
            """
            INSERT INTO payments.refunds
                (id, payment_id, amount_paise, reason, status, source, requested_by)
            VALUES (:id, :p, :amt, :reason,
                    CASE WHEN :source = 'system' THEN 'approved' ELSE 'requested' END,
                    :source, :by)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            {
                "id": refund_id,
                "p": payment_id,
                "amt": amount_paise,
                "reason": reason,
                "source": source,
                "by": requested_by,
            },
        )
        return row is not None

    def get_for_update(self, refund_id: uuid.UUID) -> RefundRow | None:
        r = self._one(_REFUND_SELECT + " WHERE r.id = :id FOR UPDATE OF r", {"id": refund_id})
        return _refund(r) if r else None

    def next_to_process(self) -> RefundRow | None:
        """One approved refund, locked; SKIP LOCKED lets several workers share the queue."""
        r = self._one(
            _REFUND_SELECT + " WHERE r.status = 'approved' ORDER BY r.created_at LIMIT 1 "
            "FOR UPDATE OF r SKIP LOCKED",
            {},
        )
        return _refund(r) if r else None

    def set_status(self, refund_id: uuid.UUID, status: str, **cols: Any) -> None:
        sets = ", ".join(["status = :status", *(f"{k} = :{k}" for k in cols)])
        self._s.execute(
            text(f"UPDATE payments.refunds SET {sets} WHERE id = :id"),
            {"id": refund_id, "status": status, **cols},
        )

    def record_failure(self, refund_id: uuid.UUID, error: str, give_up_after: int) -> int:
        attempts = int(
            self._s.execute(
                text(
                    """
                    UPDATE payments.refunds
                    SET attempts = attempts + 1, last_error = :err,
                        status = CASE WHEN attempts + 1 >= :max THEN 'failed' ELSE status END
                    WHERE id = :id RETURNING attempts
                    """
                ),
                {"id": refund_id, "err": error[:500], "max": give_up_after},
            ).scalar_one()
        )
        return attempts

    def settle_order(self, payment_id: uuid.UUID, order_id: uuid.UUID) -> None:
        """After a processed refund: full -> order 'refunded' + payment 'refunded';
        otherwise order 'partially_refunded'."""
        self._s.execute(
            text(
                """
                WITH t AS (
                    SELECT p.amount_paise AS paid,
                           COALESCE(sum(r.amount_paise) FILTER (WHERE r.status = 'processed'), 0)
                               AS back
                    FROM payments.payments p
                    LEFT JOIN payments.refunds r ON r.payment_id = p.id
                    WHERE p.id = :p GROUP BY p.amount_paise
                )
                UPDATE payments.orders o SET status = CASE WHEN t.back >= t.paid
                    THEN 'refunded' ELSE 'partially_refunded' END
                FROM t WHERE o.id = :o
                """
            ),
            {"p": payment_id, "o": order_id},
        )
        self._s.execute(
            text(
                """
                UPDATE payments.payments p SET status = 'refunded'
                WHERE p.id = :p AND p.amount_paise <= (
                    SELECT COALESCE(sum(amount_paise), 0) FROM payments.refunds
                    WHERE payment_id = :p AND status = 'processed')
                """
            ),
            {"p": payment_id},
        )


_ACCESS_COLS = (
    "user_id, access_until, autopay_status, autopay_gateway, autopay_subscription_id, "
    "autopay_url, autopay_amount_paise, autopay_tax_paise, autopay_period_days"
)


def _access(r: Any) -> AccessRow:
    return AccessRow(**{k: r[k] for k in _ACCESS_COLS.split(", ")})


_SETTINGS_COLS = (
    "unlock_model, base_paise, gst_bps, period_days, welcome_days, referral_days, updated_at"
)


class SqlPlan:
    """``PlanStore``: payments.plan_settings / plan_access / plan_grants + plan orders."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def _one(self, sql: str, params: dict[str, Any] | None = None) -> Any:
        return self._s.execute(text(sql), params or {}).mappings().first()

    # ------------------------------------------------------------ settings (one row)
    def settings(self) -> PlanSettings:
        return PlanSettings(**self._one(f"SELECT {_SETTINGS_COLS} FROM payments.plan_settings"))

    def settings_for_update(self) -> PlanSettings:
        return PlanSettings(
            **self._one(f"SELECT {_SETTINGS_COLS} FROM payments.plan_settings FOR UPDATE")
        )

    def save_settings(self, s: PlanSettings, staff_id: uuid.UUID, at: datetime) -> None:
        self._s.execute(
            text(
                """
                UPDATE payments.plan_settings SET unlock_model = :m, base_paise = :b,
                    gst_bps = :g, period_days = :p, welcome_days = :w, referral_days = :r,
                    updated_at = :at, updated_by = :by
                """
            ),
            {
                "m": s.unlock_model,
                "b": s.base_paise,
                "g": s.gst_bps,
                "p": s.period_days,
                "w": s.welcome_days,
                "r": s.referral_days,
                "at": at,
                "by": staff_id,
            },
        )

    # ------------------------------------------------------------ access
    def access_for_update(self, user_id: uuid.UUID) -> AccessRow | None:
        r = self._one(
            f"SELECT {_ACCESS_COLS} FROM payments.plan_access WHERE user_id = :u FOR UPDATE",
            {"u": user_id},
        )
        return _access(r) if r else None

    def create_access(self, user_id: uuid.UUID, access_until: datetime) -> bool:
        r = self._one(
            "INSERT INTO payments.plan_access (user_id, access_until) VALUES (:u, :t) "
            "ON CONFLICT (user_id) DO NOTHING RETURNING user_id",
            {"u": user_id, "t": access_until},
        )
        return r is not None

    def set_access_until(self, user_id: uuid.UUID, until: datetime, at: datetime) -> None:
        self._s.execute(
            text(
                "UPDATE payments.plan_access SET access_until = :t, updated_at = :at "
                "WHERE user_id = :u"
            ),
            {"u": user_id, "t": until, "at": at},
        )

    def add_grant(
        self,
        grant_id: uuid.UUID,
        user_id: uuid.UUID,
        source: str,
        days: int,
        starts_at: datetime,
        ends_at: datetime,
        order_id: uuid.UUID | None = None,
        referee_id: uuid.UUID | None = None,
        staff_id: uuid.UUID | None = None,
        note: str | None = None,
    ) -> bool:
        """False = the same grant exists (one welcome, one per friend, one per order)."""
        r = self._one(
            """
            INSERT INTO payments.plan_grants (id, user_id, source, days, starts_at, ends_at,
                                              order_id, referee_id, staff_id, note)
            VALUES (:id, :u, :src, :d, :s, :e, :o, :ref, :staff, :note)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            {
                "id": grant_id,
                "u": user_id,
                "src": source,
                "d": days,
                "s": starts_at,
                "e": ends_at,
                "o": order_id,
                "ref": referee_id,
                "staff": staff_id,
                "note": note,
            },
        )
        return r is not None

    def paid_cover(self, user_id: uuid.UUID, at: datetime) -> bool:
        """A paid month is running, or is booked to start when the free days end."""
        return (
            self._one(
                "SELECT 1 AS x FROM payments.plan_grants WHERE user_id = :u "
                "AND source IN ('purchase', 'autopay') AND ends_at > :t LIMIT 1",
                {"u": user_id, "t": at},
            )
            is not None
        )

    def referral_days_earned(self, user_id: uuid.UUID) -> int:
        r = self._one(
            "SELECT coalesce(sum(days), 0) AS d FROM payments.plan_grants "
            "WHERE user_id = :u AND source = 'referral'",
            {"u": user_id},
        )
        return int(r["d"])

    def grants(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        rows = self._s.execute(
            text(
                "SELECT source, days, starts_at, ends_at, order_id, note, created_at "
                "FROM payments.plan_grants WHERE user_id = :u "
                "ORDER BY created_at DESC LIMIT :n"
            ),
            {"u": user_id, "n": limit},
        ).mappings()
        return [dict(r) for r in rows]

    # ------------------------------------------------------------ auto-pay
    _AUTOPAY_COLS = frozenset({"autopay_status", "autopay_url"})

    def set_autopay(self, user_id: uuid.UUID, at: datetime, **cols: Any) -> None:
        if not cols or set(cols) - self._AUTOPAY_COLS:
            raise ValueError(f"set_autopay: only {sorted(self._AUTOPAY_COLS)}")
        sets = ", ".join(f"{k} = :{k}" for k in cols)
        self._s.execute(
            text(f"UPDATE payments.plan_access SET {sets}, updated_at = :at WHERE user_id = :u"),
            {**cols, "u": user_id, "at": at},
        )

    def start_autopay(
        self,
        user_id: uuid.UUID,
        gateway: str,
        subscription_id: str,
        url: str | None,
        amount_paise: int,
        tax_paise: int,
        period_days: int,
        at: datetime,
    ) -> bool:
        """False = auto-pay was already pending or on (a parallel tap won)."""
        r = self._one(
            """
            UPDATE payments.plan_access
            SET autopay_status = 'pending', autopay_gateway = :g,
                autopay_subscription_id = :sid, autopay_url = :url,
                autopay_amount_paise = :amt, autopay_tax_paise = :tax,
                autopay_period_days = :p, updated_at = :at
            WHERE user_id = :u AND autopay_status NOT IN ('pending', 'active')
            RETURNING user_id
            """,
            {
                "u": user_id,
                "g": gateway,
                "sid": subscription_id,
                "url": url,
                "amt": amount_paise,
                "tax": tax_paise,
                "p": period_days,
                "at": at,
            },
        )
        return r is not None

    def access_by_subscription(self, gateway: str, subscription_id: str) -> AccessRow | None:
        r = self._one(
            f"SELECT {_ACCESS_COLS} FROM payments.plan_access "
            "WHERE autopay_gateway = :g AND autopay_subscription_id = :s FOR UPDATE",
            {"g": gateway, "s": subscription_id},
        )
        return _access(r) if r else None

    # ------------------------------------------------------------ orders
    def live_plan_order(self, user_id: uuid.UUID) -> OrderRow | None:
        r = self._one(
            f"SELECT {_ORDER_COLS} FROM payments.orders WHERE user_id = :u "
            "AND kind = 'subscription' AND status = 'created'",
            {"u": user_id},
        )
        return _order(r) if r else None

    def insert_plan_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        amount_paise: int,
        tax_paise: int,
        period_days: int,
        gateway: str,
        gateway_order_id: str,
        idempotency_key: str,
        paid_at: datetime | None = None,
    ) -> bool:
        """``paid_at`` set = money already captured (an auto-pay month): the order is born
        'paid', so it never meets ``orders_one_live_plan`` (one UNPAID plan order per user)."""
        r = self._one(
            """
            INSERT INTO payments.orders
                (id, user_id, kind, amount_paise, tax_paise, period_days, gateway,
                 gateway_order_id, idempotency_key, status, paid_at)
            VALUES (:id, :u, 'subscription', :amt, :tax, :p, :g, :go, :k,
                    CASE WHEN CAST(:paid AS timestamptz) IS NULL THEN 'created' ELSE 'paid' END,
                    :paid)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            {
                "paid": paid_at,
                "id": order_id,
                "u": user_id,
                "amt": amount_paise,
                "tax": tax_paise,
                "p": period_days,
                "g": gateway,
                "go": gateway_order_id,
                "k": idempotency_key,
            },
        )
        return r is not None

    def insert_plan_unlock_order(
        self,
        order_id: uuid.UUID,
        user_id: uuid.UUID,
        application_id: uuid.UUID,
        idempotency_key: str,
        at: datetime,
    ) -> bool:
        """A contact unlocked by the plan: a ₹0 order, paid at once (no payment, no ledger)."""
        r = self._one(
            """
            INSERT INTO payments.orders
                (id, user_id, kind, application_id, amount_paise, gateway, gateway_order_id,
                 status, idempotency_key, paid_at)
            VALUES (:id, :u, 'unlock', :a, 0, 'plan', :go, 'paid', :k, :t)
            ON CONFLICT DO NOTHING
            RETURNING id
            """,
            {
                "id": order_id,
                "u": user_id,
                "a": application_id,
                "go": f"plan:{order_id}",
                "k": idempotency_key,
                "t": at,
            },
        )
        return r is not None

    # ------------------------------------------------------------ reminders and admin numbers
    def due_reminders(self, now: datetime, until: datetime, limit: int) -> list[AccessRow]:
        rows = self._s.execute(
            text(
                f"SELECT {_ACCESS_COLS} FROM payments.plan_access "
                "WHERE access_until > :now AND access_until <= :until "
                "AND autopay_status <> 'active' "
                "AND reminded_for IS DISTINCT FROM access_until "
                "ORDER BY access_until LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"now": now, "until": until, "n": limit},
        ).mappings()
        return [_access(r) for r in rows]

    def mark_reminded(self, user_id: uuid.UUID, access_until: datetime) -> None:
        self._s.execute(
            text("UPDATE payments.plan_access SET reminded_for = :t WHERE user_id = :u"),
            {"u": user_id, "t": access_until},
        )

    def stats(self, now: datetime) -> dict[str, int]:
        r = self._one(
            """
            SELECT
              (SELECT count(*) FROM payments.plan_access WHERE access_until > :now)
                AS with_access,
              (SELECT count(DISTINCT user_id) FROM payments.plan_grants
                WHERE source IN ('purchase', 'autopay') AND starts_at <= :now
                  AND ends_at > :now) AS paying,
              (SELECT count(*) FROM payments.plan_access WHERE autopay_status = 'active')
                AS autopay_active,
              (SELECT count(*) FROM payments.plan_access WHERE autopay_status = 'halted')
                AS autopay_halted,
              (SELECT count(*) FROM payments.orders WHERE kind = 'subscription'
                AND status = 'paid' AND paid_at > :now - interval '30 days') AS paid_30d,
              (SELECT coalesce(sum(amount_paise), 0) FROM payments.orders
                WHERE kind = 'subscription' AND status = 'paid'
                  AND paid_at > :now - interval '30 days') AS revenue_30d_paise,
              (SELECT count(*) FROM payments.plan_grants WHERE source = 'referral'
                AND created_at > :now - interval '30 days') AS referral_grants_30d
            """,
            {"now": now},
        )
        return {k: int(v) for k, v in dict(r).items()}


class SqlPaymentsUoW:
    """One session = one transaction: payment, order status, ledger lines, unlock row and the
    ContactUnlocked event commit together, or not at all."""

    payments: SqlPayments
    refunds: SqlRefunds
    referrals: SqlReferrals
    plan: SqlPlan
    outbox: SqlOutbox
    audit: SqlAuditLog

    def __init__(self, session_factory: sessionmaker[Session]) -> None:
        self._factory = session_factory
        self._session: Session | None = None
        self._committed = False

    def __enter__(self) -> SqlPaymentsUoW:
        self._session = self._factory()
        self._session.begin()
        self._committed = False
        self.payments = SqlPayments(self._session)
        self.outbox = SqlOutbox(self._session, aggregate_type="Order")
        self.refunds = SqlRefunds(self._session)
        self.referrals = SqlReferrals(self._session)
        self.plan = SqlPlan(self._session)
        self.audit = SqlAuditLog(self._session)
        self.prices = SqlPriceAdmin(self._session)
        self.categories = SqlCategoryAdmin(self._session)
        return self

    def __exit__(self, *exc: object) -> None:
        assert self._session is not None
        try:
            if not self._committed:
                self._session.rollback()
        finally:
            self._session.close()
            self._session = None

    def commit(self) -> None:
        assert self._session is not None
        self._session.commit()
        self._committed = True
