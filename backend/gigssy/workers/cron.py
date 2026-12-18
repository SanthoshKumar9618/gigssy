"""Singleton cron maintenance SQL / job definitions (doc 4 & 8).

Job expiry (BR-17) is NOT plain SQL here any more: a bulk UPDATE would bypass the Job
aggregate (no JobExpired event, pending applications left dangling) and the old statement
also tried ``filled -> expired``, which the jobs_transition trigger rejects. It runs as the
``ExpireDueJobs`` use case from the worker loop instead (see ``gigssy.workers.__main__``).

The outbox and idempotency-key purges that used to be listed here were never run (S5,
finding D7). They now run daily, in batches, from ``gigssy.workers.retention``.
"""

from __future__ import annotations

CRON_JOBS: dict[str, str] = {
    "reconcile_pending_orders_15m": (
        "SELECT id, gateway, gateway_order_id FROM payments.orders "
        "WHERE status = 'created' AND created_at < now() - interval '15 minutes';"
    ),
}
