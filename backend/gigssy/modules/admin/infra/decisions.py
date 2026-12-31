"""Everything that waits for a person at Gigssy, in one list, oldest first (A10).

Read-only across module schemas, like the KPIs. Deciding happens on each queue's own page, with
its own rules; here staff only say "I'm on it" (``take``), so two people don't do the same work.
A case keeps its owner in ``safety.disputes.assigned_to`` (A2).
"""

from __future__ import annotations

import uuid
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from gigssy.shared.audit import AuditEntry, SqlAuditLog
from gigssy.shared.kernel import Conflict, NotFound

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

LIMIT = 200
TAKEABLE = ("kyc", "report", "refund", "refund_failed", "contact", "announcement")

# queue, item, the person it is about, waiting since, who asked (another admin has to decide),
# and one short fact.
_WAITING = {
    "kyc": "SELECT 'kyc', id, user_id, submitted_at, NULL::uuid, method "
    "FROM trust.kyc_submissions WHERE status = 'in_review'",
    "report": "SELECT 'report', id, reported_user_id, created_at, NULL::uuid, reason "
    "FROM safety.reports WHERE status = 'open'",
    "case": "SELECT 'case', id, opened_by, waiting_since, NULL::uuid, kind "
    "FROM safety.disputes WHERE status = 'open'",
    "refund": "SELECT 'refund', r.id, o.user_id, r.created_at, r.requested_by, r.reason "
    "FROM payments.refunds r JOIN payments.payments p ON p.id = r.payment_id "
    "JOIN payments.orders o ON o.id = p.order_id WHERE r.status = 'requested'",
    "refund_failed": "SELECT 'refund_failed', r.id, o.user_id, r.created_at, NULL::uuid, r.reason "
    "FROM payments.refunds r JOIN payments.payments p ON p.id = r.payment_id "
    "JOIN payments.orders o ON o.id = p.order_id WHERE r.status = 'failed'",
    "contact": "SELECT 'contact', id, user_id, requested_at, requested_by, kind "
    "FROM identity.contact_changes WHERE status = 'requested'",
    "announcement": "SELECT 'announcement', id, NULL::uuid, requested_at, requested_by, title "
    "FROM notify.announcements WHERE status = 'requested'",
}


def _sql(queues: tuple[str, ...]) -> str:
    waiting = " UNION ALL ".join(_WAITING[q] for q in queues)
    return f"""
WITH w (queue, item_id, person_id, since, asked_by, about) AS ({waiting})
SELECT w.queue, w.item_id, w.person_id, p.display_name AS person_name, w.since, w.about,
       w.asked_by, a.display_name AS asked_by_name,
       COALESCE(q.owner_id, d.assigned_to) AS owner_id, o.display_name AS owner_name
FROM w
LEFT JOIN identity.users p ON p.id = w.person_id
LEFT JOIN identity.users a ON a.id = w.asked_by
LEFT JOIN ops.queue_owners q ON q.queue = w.queue AND q.item_id = w.item_id
LEFT JOIN safety.disputes d ON w.queue = 'case' AND d.id = w.item_id
LEFT JOIN identity.users o ON o.id = COALESCE(q.owner_id, d.assigned_to)
ORDER BY w.since, w.item_id
LIMIT :n
"""


def queues_for(roles: list[str] | set[str] | frozenset[str]) -> tuple[str, ...]:
    """A reviewer only decides about IDs."""
    return tuple(_WAITING) if "admin" in roles else ("kyc",)


def read_decisions(sf: sessionmaker[Session], queues: tuple[str, ...]) -> list[dict[str, Any]]:
    with sf() as s:
        return [dict(r) for r in s.execute(text(_sql(queues)), {"n": LIMIT}).mappings()]


def take(
    sf: sessionmaker[Session], staff_id: uuid.UUID, queue: str, item_id: uuid.UUID, ip: str | None
) -> None:
    """409 = a colleague has it (they give it back, or take theirs over on purpose: ``give_back``
    works for any admin)."""
    with sf.begin() as s:
        waiting = s.scalar(
            text(
                f"WITH w (queue, item_id, person_id, since, asked_by, about) "
                f"AS ({_WAITING[queue]}) SELECT count(*) FROM w WHERE item_id = :i"
            ),
            {"i": item_id},
        )
        if not waiting:
            raise NotFound("waiting item")
        owner = s.scalar(
            text(
                "INSERT INTO ops.queue_owners (queue, item_id, owner_id, taken_at) "
                "VALUES (:q, :i, :o, now()) "
                "ON CONFLICT (queue, item_id) DO UPDATE SET owner_id = queue_owners.owner_id "
                "RETURNING owner_id"
            ),
            {"q": queue, "i": item_id, "o": staff_id},
        )
        if owner != staff_id:
            raise Conflict("a colleague already has this one")
        _audit(s, staff_id, "queue.take", queue, item_id, ip)


def give_back(
    sf: sessionmaker[Session], staff_id: uuid.UUID, queue: str, item_id: uuid.UUID, ip: str | None
) -> None:
    with sf.begin() as s:
        gone = s.scalar(
            text(
                "DELETE FROM ops.queue_owners WHERE queue = :q AND item_id = :i RETURNING owner_id"
            ),
            {"q": queue, "i": item_id},
        )
        if gone is not None:
            _audit(s, staff_id, "queue.give_back", queue, item_id, ip)


def _audit(
    s: Session, by: uuid.UUID, action: str, queue: str, item_id: uuid.UUID, ip: str | None
) -> None:
    SqlAuditLog(s).append(AuditEntry(by, "staff", action, queue, item_id, {}, ip))
