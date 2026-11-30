"""Singleton cron maintenance SQL / job definitions (doc 4 & 8)."""

from __future__ import annotations

CRON_JOBS: dict[str, str] = {
    "expire_past_jobs_5m": (
        "UPDATE jobs.jobs SET status = 'expired' "
        "WHERE status IN ('open', 'filled') AND ends_at < now();"
    ),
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
