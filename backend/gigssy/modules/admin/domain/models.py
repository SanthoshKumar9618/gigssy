"""Admin bounded context: audit actions & operational KPI snapshot."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class OpsKpiSnapshot:
    open_jobs: int
    applications_today: int
    unlocks_today: int
    unlock_to_hire_pct: float
    kyc_queue_depth: int
    oldest_kyc_minutes: int
    dead_letters_count: int
    plan_paid_today_paise: int = 0
    # F4.7: the safety and privacy queues staff must keep short
    open_reports: int = 0
    oldest_report_minutes: int = 0
    open_disputes: int = 0  # cases waiting for us (6.2), not those waiting for the person
    oldest_dispute_minutes: int = 0
    police_checks_waiting: int = 0
    oldest_police_minutes: int = 0
    no_shows_7d: int = 0
    apply_bans_active: int = 0
    deletions_pending: int = 0
    deletions_stuck: int = 0
    contact_changes_waiting: int = 0  # A4: a second admin decides
    oldest_contact_change_minutes: int = 0
    # F5.3 daily ops: the money queues
    announcements_waiting: int = 0  # for a second admin (A9)
    oldest_announcement_minutes: int = 0
    refunds_waiting: int = 0  # requested or approved, not sent to the gateway yet
    oldest_refund_minutes: int = 0
    refunds_failed: int = 0  # the gateway refused; needs a person
    stuck_unlocks: int = 0  # paid over 10 minutes ago, contact still not unlocked
    # S3: is the background worker running? None = no running worker has ever beaten.
    worker_last_seen_seconds: int | None = None
    outbox_oldest_seconds: int = 0  # the oldest event still waiting for the worker
