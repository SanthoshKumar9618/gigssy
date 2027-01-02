"""Staff views of the money path (doc 10, Phase 3 admin): orders, refunds, webhook log,
unlocks per user, and the ledger balance check. Read-only; actions go through use cases."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

if TYPE_CHECKING:
    from sqlalchemy.orm import Session, sessionmaker

# The nightly check: every transaction's debits must equal its credits.
UNBALANCED_TXNS_SQL = """
SELECT txn_id,
       sum(CASE direction WHEN 'D' THEN amount_paise ELSE 0 END) AS debits,
       sum(CASE direction WHEN 'C' THEN amount_paise ELSE 0 END) AS credits
FROM payments.ledger_entries
GROUP BY txn_id
HAVING sum(CASE direction WHEN 'D' THEN amount_paise ELSE -amount_paise END) <> 0
"""


@dataclass
class SqlPaymentsAdminRead:
    session_factory: sessionmaker[Session]

    def _q(self, sql: str, params: dict[str, Any]) -> list[dict[str, Any]]:
        with self.session_factory() as s:
            return [dict(r) for r in s.execute(text(sql), params).mappings().all()]

    def orders(
        self, status: str | None, user_id: uuid.UUID | None, limit: int, offset: int = 0
    ) -> list[dict[str, Any]]:
        return self._q(
            """
            SELECT o.id AS order_id, o.user_id, p.display_name AS user_name, o.kind,
                   o.application_id, o.amount_paise, o.gateway, o.gateway_order_id, o.status,
                   o.created_at, o.paid_at, cp.payment_id,
                   CASE WHEN cp.payment_id IS NULL THEN 0
                        ELSE cp.amount_paise - cp.refunded END AS refundable_paise
            FROM payments.orders o
            LEFT JOIN identity.public_profiles p ON p.id = o.user_id
            -- The captured payment (if any) and what is still refundable on it: same rule as
            -- ManualRefunds.request (requested + approved + processed count as taken).
            LEFT JOIN LATERAL (
                SELECT pay.id AS payment_id, pay.amount_paise,
                       COALESCE((SELECT sum(x.amount_paise) FROM payments.refunds x
                                 WHERE x.payment_id = pay.id
                                   AND x.status IN ('requested','approved','processed')), 0)
                           AS refunded
                FROM payments.payments pay
                WHERE pay.order_id = o.id AND pay.status IN ('captured', 'refunded')
                ORDER BY pay.created_at LIMIT 1
            ) cp ON true
            WHERE (CAST(:status AS text) IS NULL OR o.status = :status)
              AND (CAST(:u AS uuid) IS NULL OR o.user_id = CAST(:u AS uuid))
            ORDER BY o.created_at DESC, o.id DESC LIMIT :limit OFFSET :offset
            """,
            {"status": status, "u": user_id, "limit": limit, "offset": offset},
        )

    def payer(self, payment_id: uuid.UUID) -> dict[str, Any] | None:
        """Whose payment it is, for the receipt staff open."""
        rows = self._q(
            """
            SELECT o.user_id, p.display_name AS user_name
            FROM payments.payments pay
            JOIN payments.orders o ON o.id = pay.order_id
            LEFT JOIN identity.public_profiles p ON p.id = o.user_id
            WHERE pay.id = :p
            """,
            {"p": payment_id},
        )
        return rows[0] if rows else None

    def refunds(self, status: str | None, limit: int, offset: int = 0) -> list[dict[str, Any]]:
        return self._q(
            """
            SELECT r.id AS refund_id, r.payment_id, p.order_id, o.user_id, r.amount_paise,
                   r.reason, r.status, r.source, r.requested_by, r.approved_by, r.attempts,
                   r.last_error, r.gateway_refund_id, r.created_at, r.processed_at
            FROM payments.refunds r
            JOIN payments.payments p ON p.id = r.payment_id
            JOIN payments.orders o ON o.id = p.order_id
            WHERE (CAST(:status AS text) IS NULL OR r.status = :status)
            ORDER BY r.created_at DESC, r.id DESC LIMIT :limit OFFSET :offset
            """,
            {"status": status, "limit": limit, "offset": offset},
        )

    def webhooks(self, only_problems: bool, limit: int, offset: int = 0) -> list[dict[str, Any]]:
        return self._q(
            """
            SELECT id, gateway, event_id, event_type, signature_ok, error, received_at,
                   processed_at
            FROM payments.webhook_events
            WHERE NOT :only OR signature_ok = false OR error IS NOT NULL
            ORDER BY received_at DESC, id DESC LIMIT :limit OFFSET :offset
            """,
            {"only": only_problems, "limit": limit, "offset": offset},
        )

    def unlocks_of(self, user_id: uuid.UUID, limit: int) -> list[dict[str, Any]]:
        return self._q(
            """
            SELECT u.id AS unlock_id, u.application_id, u.job_id, u.order_id, u.granted_at,
                   o.amount_paise, o.status AS order_status
            FROM payments.unlocks u JOIN payments.orders o ON o.id = u.order_id
            WHERE u.freelancer_id = :u ORDER BY u.granted_at DESC LIMIT :limit
            """,
            {"u": user_id, "limit": limit},
        )

    def unbalanced(self) -> list[dict[str, Any]]:
        return self._q(UNBALANCED_TXNS_SQL, {})

    def ledger_totals(self) -> dict[str, int]:
        rows = self._q(
            "SELECT account, sum(CASE direction WHEN 'D' THEN amount_paise "
            "ELSE -amount_paise END) AS net FROM payments.ledger_entries GROUP BY account",
            {},
        )
        return {r["account"]: int(r["net"]) for r in rows}
