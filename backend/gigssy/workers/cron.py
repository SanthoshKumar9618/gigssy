"""Singleton cron maintenance SQL / job definitions (doc 4 & 8).

Job expiry (BR-17) is NOT plain SQL here any more: a bulk UPDATE would bypass the Job
aggregate (no JobExpired event, pending applications left dangling) and the old statement
also tried ``filled -> expired``, which the jobs_transition trigger rejects. It runs as the
``ExpireDueJobs`` use case from the worker loop instead (see ``gigssy.workers.__main__``).
"""

from __future__ import annotations

CRON_JOBS: dict[str, str] = {
    "purge_idempotency_keys_1h": (
        "DELETE FROM ops.idempotency_keys WHERE created_at < now() - interval '24 hours';"
    ),
    "purge_published_outbox_daily": (
        "DELETE FROM ops.outbox WHERE published_at < now() - interval '7 days';"
    ),
    "reconcile_pending_orders_15m": (
        "SELECT id, gateway, gateway_order_id FROM payments.orders "
        "WHERE status = 'created' AND created_at < now() - interval '15 minutes';"
    ),
}
