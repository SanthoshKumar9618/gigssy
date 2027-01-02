"""What a person paid to Gigssy and got back, month by month (redesign 6.6).

Real money only: a contact opened free has an order but no payment, so it isn't here.
A refund is listed once it is decided; one that staff asked for or rejected is not shown.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.modules.payments.application.unlocks import ApplicationFactsLookup
from gigssy.modules.payments.domain.models import gst_in_sale
from gigssy.shared.kernel import NotFound
from gigssy.shared.months import Month, month_of

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

# Job ids -> (title, client's name). Jobs' answer, wired in the composition root.
GigLabels = Callable[[list[uuid.UUID]], dict[uuid.UUID, tuple[str, str | None]]]


@dataclass(frozen=True)
class MoneyLine:
    payment_id: uuid.UUID
    refund_id: uuid.UUID | None  # None = the payment itself
    kind: str
    gig_title: str | None
    amount_paise: int
    at: datetime
    status: str
    reason: str | None


@dataclass(frozen=True)
class MyMoney:
    month: str
    first_month: str | None
    items: list[MoneyLine]
    fees_paise: int


@dataclass(frozen=True)
class RefundLine:
    refund_id: uuid.UUID
    amount_paise: int
    reason: str
    status: str
    decided_at: datetime
    refunded_at: datetime | None


@dataclass(frozen=True)
class MyPayment:
    payment_id: uuid.UUID
    kind: str
    job_id: uuid.UUID | None
    gig_title: str | None
    amount_paise: int
    tax_paise: int | None
    gstin: str | None  # Gigssy's GST number, for the receipt
    paid_at: datetime
    reference: str | None
    refunds: list[RefundLine]


# refunds.status -> what the person is told. 'failed' waits for staff, who retry it.
_REFUND = {"approved": "on_the_way", "failed": "delayed", "processed": "refunded"}
_REFUNDS = "r.status IN ('approved', 'failed', 'processed')"

_PAID = """
    SELECT p.id AS payment_id, o.kind, coalesce(o.job_id, u.job_id) AS job_id, o.application_id,
           p.amount_paise, coalesce(p.captured_at, p.created_at) AS at, o.tax_paise,
           o.gateway_order_id
    FROM payments.payments p
    JOIN payments.orders o ON o.id = p.order_id
    LEFT JOIN payments.unlocks u ON u.order_id = o.id
    WHERE o.user_id = :u AND p.status IN ('captured', 'refunded')
"""


@dataclass
class SqlMyPayments:
    session_factory: sessionmaker[Session]
    facts: ApplicationFactsLookup
    gig_labels: GigLabels

    def of(self, user_id: uuid.UUID, month: Month) -> MyMoney:
        with self.session_factory() as s:
            rows = s.execute(
                text(
                    f"""
                    WITH paid AS ({_PAID}), lines AS (
                      SELECT payment_id, CAST(NULL AS uuid) AS refund_id, kind, job_id,
                             application_id, amount_paise, at, 'paid' AS status,
                             CAST(NULL AS text) AS reason
                      FROM paid
                      UNION ALL
                      SELECT paid.payment_id, r.id, paid.kind, paid.job_id, paid.application_id,
                             r.amount_paise, coalesce(r.processed_at, r.created_at), r.status,
                             r.reason
                      FROM paid JOIN payments.refunds r ON r.payment_id = paid.payment_id
                      WHERE {_REFUNDS}
                    )
                    SELECT * FROM lines WHERE at >= :start AND at < :end
                    ORDER BY at DESC, refund_id NULLS LAST, payment_id
                    """
                ),
                {"u": user_id, "start": month.start, "end": month.end},
            ).all()
            total = s.execute(
                text(
                    f"""
                    WITH paid AS ({_PAID})
                    SELECT min(at) AS first,
                      coalesce(sum(amount_paise - (
                        SELECT coalesce(sum(r.amount_paise), 0) FROM payments.refunds r
                        WHERE r.payment_id = paid.payment_id AND {_REFUNDS}
                      )) FILTER (WHERE at >= :start AND at < :end), 0) AS fees
                    FROM paid
                    """
                ),
                {"u": user_id, "start": month.start, "end": month.end},
            ).one()
        titles = self._titles(rows)
        return MyMoney(
            month=month.label,
            first_month=month_of(total.first) if total.first else None,
            items=[
                MoneyLine(
                    payment_id=r.payment_id,
                    refund_id=r.refund_id,
                    kind=r.kind,
                    gig_title=titles.get(r.payment_id),
                    amount_paise=r.amount_paise,
                    at=r.at,
                    status=_REFUND.get(r.status, "paid"),
                    reason=r.reason,
                )
                for r in rows
            ],
            fees_paise=int(total.fees),
        )

    def one(self, user_id: uuid.UUID, payment_id: uuid.UUID) -> MyPayment:
        with self.session_factory() as s:
            r = s.execute(
                text(f"{_PAID} AND p.id = :p"), {"u": user_id, "p": payment_id}
            ).one_or_none()
            if r is None:
                raise NotFound("payment")
            refunds = s.execute(
                text(
                    "SELECT id, amount_paise, reason, status, created_at, processed_at "
                    f"FROM payments.refunds r WHERE payment_id = :p AND {_REFUNDS} "
                    "ORDER BY created_at, id"
                ),
                {"p": payment_id},
            ).all()
        return MyPayment(
            payment_id=r.payment_id,
            kind=r.kind,
            job_id=self._job_id(r),
            gig_title=self._titles([r]).get(r.payment_id),
            amount_paise=r.amount_paise,
            # What the ledger booked as GST: stored on a plan order, worked out for the others.
            tax_paise=gst_in_sale(r.amount_paise) if r.tax_paise is None else r.tax_paise,
            gstin=self._gstin(),
            paid_at=r.at,
            reference=r.gateway_order_id,
            refunds=[
                RefundLine(
                    refund_id=x.id,
                    amount_paise=x.amount_paise,
                    reason=x.reason,
                    status=_REFUND[x.status],
                    decided_at=x.created_at,
                    refunded_at=x.processed_at if x.status == "processed" else None,
                )
                for x in refunds
            ],
        )

    def _gstin(self) -> str | None:
        with self.session_factory() as s:
            value = s.execute(text("SELECT gstin FROM payments.plan_settings")).scalar()
        return None if value is None else str(value)

    def _job_id(self, row: Any) -> uuid.UUID | None:
        """Money that came too late to unlock has no unlock row: ask Jobs whose gig it was."""
        if row.job_id is None and row.application_id is not None:
            facts = self.facts(row.application_id)
            return facts.job_id if facts else None
        job_id: uuid.UUID | None = row.job_id
        return job_id

    def _titles(self, rows: Any) -> dict[uuid.UUID, str]:
        jobs = {r.payment_id: self._job_id(r) for r in rows}
        labels = self.gig_labels([*{j for j in jobs.values() if j}])
        return {p: labels[j][0] for p, j in jobs.items() if j in labels}
