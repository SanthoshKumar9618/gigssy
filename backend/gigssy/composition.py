"""Application composition root: the ONLY place where modules are connected to each other.

Modules may not import each other (import-linter, doc 2). Here, outside ``gigssy.modules``,
we build every module's services and plug one module's public gateway into another module's
port, e.g. Media's gateway into Trust's ``MediaLookup``, and Identity's badge handlers onto
the event bus that relays Trust's events. Both the API (``main.py``) and the worker use it.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from gigssy.modules.chat.infra.wiring import ChatServices, build_chat
from gigssy.modules.identity.application.use_cases import decrypt_address
from gigssy.modules.identity.infra.wiring import IdentityServices, build_identity
from gigssy.modules.jobs.application.use_cases import ApplicantProfile
from gigssy.modules.jobs.infra.wiring import JobsServices, build_jobs
from gigssy.modules.media import MediaFactsDTO
from gigssy.modules.media.infra.wiring import MediaServices, build_media
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.modules.notifications.infra.wiring import (
    NotificationsServices,
    build_notifications,
)
from gigssy.modules.payments.application.boosts import JobFacts
from gigssy.modules.payments.application.unlocks import ApplicationFacts
from gigssy.modules.payments.infra.wiring import PaymentsServices, build_payments
from gigssy.modules.reviews.infra.wiring import ReviewsServices, build_reviews
from gigssy.modules.safety.infra.wiring import SafetyServices, build_safety
from gigssy.modules.trust.infra.kyc_providers import CashfreeKycConfig, build_kyc_provider
from gigssy.modules.trust.infra.wiring import TrustServices, build_trust
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainEvent
from gigssy.workers.maintenance import PartitionMaintenance
from gigssy.workers.relay import DeadLetters, SqlOutboxRelay, SqlProcessedEvents, is_transient_db

if TYPE_CHECKING:
    from sqlalchemy import Engine

    from gigssy.config import Settings


@dataclass
class Container:
    sync_engine: Engine
    identity: IdentityServices
    media: MediaServices
    trust: TrustServices
    jobs: JobsServices
    notifications: NotificationsServices
    payments: PaymentsServices
    chat: ChatServices
    safety: SafetyServices
    reviews: ReviewsServices
    data_export: DataExporter
    bus: EventBus
    relay: SqlOutboxRelay
    partitions: PartitionMaintenance
    dead_letters: DeadLetters

    def dispose(self) -> None:
        self.sync_engine.dispose()


@dataclass
class IdentityBackedApplicantDirectory:
    """Jobs' ``ApplicantDirectory`` port (doc 6 customer-supplier: Jobs says what it needs).

    KYC / police / suspended come from Identity's badges, which Trust's decisions keep current.
    ``blocked_by_client`` comes from Safety (Phase 4a): a block in EITHER direction between
    the freelancer and the job's client stops the application.
    """

    identity: IdentityServices
    safety: SafetyServices

    def profile_for(self, user_id: uuid.UUID, client_id: uuid.UUID) -> ApplicantProfile:
        with self.identity.session_factory() as session:
            badges = self.identity.gateway(session).get_badges(user_id)
        return ApplicantProfile(
            user_id=user_id,
            kyc_verified=badges.kyc_verified,
            police_cleared=badges.police_cleared,
            suspended=badges.suspended,
            blocked_by_client=user_id != client_id
            and self.safety.blocked_between(client_id, user_id),
            apply_banned=self.safety.apply_banned(user_id),
            terms_accepted=self.identity.has_accepted_legal(user_id),
        )


def _facts_from_jobs(jobs: JobsServices) -> Callable[[uuid.UUID], ApplicationFacts | None]:
    """Payments' ApplicationFacts port, answered by Jobs (customer-supplier, doc 6)."""

    def lookup(application_id: uuid.UUID) -> ApplicationFacts | None:
        f = jobs.application_facts(application_id)
        if f is None:
            return None
        return ApplicationFacts(
            f.application_id,
            f.job_id,
            f.freelancer_id,
            f.status,
            f.category,
            f.city_code,
            f.job_status,
        )

    return lookup


def _job_facts_from_jobs(jobs: JobsServices) -> Callable[[uuid.UUID], JobFacts | None]:
    """Payments' JobFacts port (boosts, BR-18), answered by Jobs."""

    def lookup(job_id: uuid.UUID) -> JobFacts | None:
        f = jobs.job_facts(job_id)
        if f is None:
            return None
        return JobFacts(f.job_id, f.client_id, f.status, f.category, f.starts_at, f.ends_at)

    return lookup


@dataclass
class PublicStatsUpdater:
    """Identity's denormalised ``rating_avg`` / ``rating_count`` / ``jobs_done`` (doc 4),
    recomputed from the owning module on each event (never +1: redelivery-safe)."""

    identity: IdentityServices
    reviews: ReviewsServices
    jobs: JobsServices

    def on_rating_submitted(self, event: DomainEvent) -> None:
        ratee = uuid.UUID(str(event.payload["ratee_id"]))
        avg, count = self.reviews.ratings().summary(ratee)
        self.identity.set_rating(ratee, avg, count)

    def on_gig_completed(self, event: DomainEvent) -> None:
        for raw in str(event.payload.get("freelancer_ids") or "").split(","):
            if raw:
                fid = uuid.UUID(raw)
                self.identity.set_jobs_done(fid, self.jobs.completed_gigs(fid))


ERASURE_STEPS = ["identity", "jobs", "chat", "notifications", "safety", "media", "reviews"]


@dataclass
class ErasureSaga:
    """DPDP right to erasure (doc 4): ``AccountErasureDue`` -> every module erases ITS OWN
    data, then records a completion flag on the request (doc 8: "per-module completion
    flags"). Each step is idempotent, so a failed step is simply replayed from the dead
    letters; the request turns 'completed' when all flags are in."""

    identity: IdentityServices
    jobs: JobsServices
    chat: ChatServices
    notifications: NotificationsServices
    safety: SafetyServices
    media: MediaServices
    reviews: ReviewsServices

    def steps(self) -> dict[str, Callable[[uuid.UUID], None]]:
        return {
            "identity": lambda u: self.identity.deletion().erase_identity(u),
            "jobs": self.jobs.erase_user,
            "chat": lambda u: self.chat.erase_user(
                u, keep_bodies=self.safety.has_open_report_against(u)
            ),
            "notifications": self.notifications.erase_user,
            "safety": self.safety.erase_user,
            "media": self.media.erase_user,
            "reviews": self.reviews.erase_user,
        }

    def handler(self, step: str) -> Callable[[DomainEvent], None]:
        fn = self.steps()[step]

        def run(event: DomainEvent) -> None:
            user_id = uuid.UUID(str(event.payload["user_id"]))
            fn(user_id)
            self.identity.deletion().mark_step(
                uuid.UUID(str(event.payload["request_id"])), step, ERASURE_STEPS
            )

        return run


@dataclass
class DataExporter:
    """DPDP right of access: everything Gigssy holds about the caller, one section per
    module (each module reads only its own tables). The export itself is audited."""

    identity: IdentityServices
    trust: TrustServices
    jobs: JobsServices
    payments: PaymentsServices
    chat: ChatServices
    notifications: NotificationsServices
    safety: SafetyServices
    media: MediaServices
    reviews: ReviewsServices

    def __call__(self, user_id: uuid.UUID) -> dict[str, object]:
        me = self.identity.get_me()(user_id)
        phone = self.identity.cipher.decrypt(me.phone_enc) if me.phone_enc else None
        address = decrypt_address(self.identity.address_cipher, me.address_enc)
        out: dict[str, object] = {
            "generated_at": datetime.now(UTC).isoformat(),
            "profile": {
                "user_id": str(me.id),
                "display_name": me.display_name,
                "phone": phone,  # their own number, in full
                "home_city_code": me.home_city_code,
                "bio": me.bio,
                "address": None if address is None else asdict(address),
                "status": me.status.value,
                "kyc_status": me.kyc_status.value,
                "police_status": me.police_status.value,
                "rating_avg": me.rating_avg,
                "rating_count": me.rating_count,
                "jobs_done": me.jobs_done,
            },
            "account": self.identity.deletion().export(user_id),
            "verification": self.trust.export_for(user_id),
            "jobs": self.jobs.export_for(user_id),
            "payments": self.payments.export_for(user_id),
            "chat": self.chat.export_for(user_id),
            "notifications": self.notifications.export_for(user_id),
            "safety": self.safety.export_for(user_id),
            "media": self.media.export_for(user_id),
            "reviews": self.reviews.export_for(user_id),
        }
        self.identity.record_export(user_id)
        return out


def build_event_bus(
    identity: IdentityServices,
    media: MediaServices,
    jobs: JobsServices,
    payments: PaymentsServices,
    chat: ChatServices,
    notifications: NotificationsServices,
    safety: SafetyServices,
    stats: PublicStatsUpdater,
    erasure: ErasureSaga,
) -> EventBus:
    """Doc 2 event table: who reacts to which event. Producers never know their consumers."""
    bus = EventBus()
    # Notifications (Phase 2b): inbox first, push second; dedupe on the event id.
    bus.subscribe("JobPosted", "notifications.nearby", notifications.on_job_posted)
    bus.subscribe(
        "ApplicationSubmitted", "notifications.tell_client", notifications.on_application_submitted
    )
    bus.subscribe(
        "ApplicantAccepted", "notifications.tell_freelancer", notifications.on_applicant_accepted
    )
    bus.subscribe("JobExpired", "notifications.job_expired", notifications.on_job_expired)
    # Phase 3a: Payments -> Jobs (reveal the address) and -> Notifications (tell the user)
    bus.subscribe("ContactUnlocked", "jobs.mark_unlocked", jobs.on_contact_unlocked)
    # Phase 3b: refunds (BR-12 saga 1) and telling the freelancer the money is back
    bus.subscribe("JobCancelled", "payments.refund_cancelled_job", payments.on_job_cancelled)
    bus.subscribe("RefundIssued", "notifications.refund_issued", notifications.on_refund_issued)
    # Worker plan (12 Dec 2026): "your plan ends in 3 days" for people without auto-pay
    bus.subscribe("PlanEndingSoon", "notifications.plan_ending", notifications.on_plan_ending_soon)
    # Phase 3c: chat opens on accept (before unlock, contacts masked); offline push
    bus.subscribe("ApplicantAccepted", "chat.open_conversation", chat.on_applicant_accepted)
    bus.subscribe("MessageSent", "notifications.chat_push", notifications.on_message_sent)
    # Phase 4a: Safety decides suspensions; Identity owns the account status
    bus.subscribe("UserSuspended", "identity.status_from_safety", identity.on_safety_decision)
    bus.subscribe("UserReinstated", "identity.status_from_safety", identity.on_safety_decision)
    bus.subscribe(
        "UserSuspended", "notifications.account_suspended", notifications.on_user_suspended
    )
    bus.subscribe("UserWarned", "notifications.account_warning", notifications.on_user_warned)
    # Phase 4b: ratings, profile numbers, BR-15 no-shows
    bus.subscribe("RatingSubmitted", "identity.rating_summary", stats.on_rating_submitted)
    bus.subscribe("GigCompleted", "identity.jobs_done", stats.on_gig_completed)
    bus.subscribe("GigCompleted", "notifications.rate_gig", notifications.on_gig_completed)
    bus.subscribe("GigCompleted", "payments.referral_reward", payments.on_gig_completed)
    bus.subscribe("NoShowRecorded", "safety.no_show_policy", safety.on_no_show_recorded)
    bus.subscribe("NoShowRecorded", "notifications.no_show", notifications.on_no_show_recorded)
    bus.subscribe("ApplyBanned", "notifications.apply_banned", notifications.on_apply_banned)
    bus.subscribe("NoShowVoided", "notifications.no_show_voided", notifications.on_no_show_voided)
    # B5: paid boosts (BR-18): Payments -> Jobs (URGENT stamp) -> Notifications (re-alert)
    bus.subscribe("JobBoosted", "jobs.apply_boost", jobs.on_job_boosted)
    bus.subscribe("JobPromoted", "notifications.boost_alert", notifications.on_job_promoted)
    # Phase 4d: DPDP erasure, one handler per module (each one a completion flag)
    for step in ERASURE_STEPS:
        bus.subscribe("AccountErasureDue", f"erase.{step}", erasure.handler(step))
    bus.subscribe(
        "ContactUnlocked", "notifications.unlock_granted", notifications.on_contact_unlocked
    )
    bus.subscribe("KycSubmitted", "identity.badge_in_review", identity.on_kyc_submitted)
    bus.subscribe("KycDecided", "identity.badge_from_kyc", identity.on_kyc_decided)
    bus.subscribe("KycDecided", "media.kyc_retention", media.on_kyc_decided)
    bus.subscribe("KycDecided", "notifications.kyc_decided", notifications.on_kyc_decided)
    bus.subscribe(
        "PoliceCheckDecided", "identity.badge_from_police", identity.on_police_check_decided
    )
    bus.subscribe(
        "PoliceCheckDecided",
        "notifications.police_decided",
        notifications.on_police_check_decided,
    )
    return bus


@dataclass
class _AvatarFilesFromMedia:
    """Identity's ``AvatarFiles`` port, answered by Media's public gateway. It asks for the
    gateway on every call (not once), so a store swapped on ``app.state.media`` is used."""

    media: MediaServices

    def describe(self, media_id: uuid.UUID) -> MediaFactsDTO | None:
        return self.media.gateway.describe(media_id)

    def signed_read_url(self, media_id: uuid.UUID, ttl_seconds: int = 60) -> str:
        return self.media.gateway.signed_read_url(media_id, ttl_seconds)

    def discard(self, media_id: uuid.UUID) -> None:
        self.media.gateway.discard(media_id)


def build_container(
    settings: Settings, db_pool_max: int | None = None, relay_threads: int = 1
) -> Container:
    """``db_pool_max``: the worker passes its own small one; the API uses the setting.
    ``relay_threads``: events handled at the same time (the worker passes more; the API only
    relays in tests)."""
    engine = create_sync_db_engine(settings.database_url, db_pool_max or settings.db_pool_max)
    session_factory = create_sync_session_factory(engine)
    identity = build_identity(settings, session_factory)
    media = build_media(settings, session_factory)
    identity.avatar_files = _AvatarFilesFromMedia(media)
    trust = build_trust(
        session_factory,
        media=media.gateway,
        has_consent=identity.has_active_consent,
        kyc_provider=build_kyc_provider(
            settings.kyc_provider,
            settings.kyc_webhook_secret,
            CashfreeKycConfig(
                client_id=settings.cashfree_kyc_client_id,
                client_secret=settings.cashfree_kyc_client_secret,
                env=settings.cashfree_kyc_env,
                api_version=settings.cashfree_kyc_api_version,
            )
            if settings.kyc_provider == "cashfree"
            else None,
        ),
        kyc_return_url=settings.kyc_return_url,
    )
    safety = build_safety(session_factory)
    jobs = build_jobs(
        settings, session_factory, IdentityBackedApplicantDirectory(identity, safety), media.gateway
    )
    notifications = build_notifications(
        settings,
        session_factory,
        identity.job_alert_audience,
        push_tokens=identity.devices.push_tokens,
        forget_token=identity.devices.forget_token,
    )
    payments = build_payments(
        settings, session_factory, _facts_from_jobs(jobs), jobs=_job_facts_from_jobs(jobs)
    )
    payments.joined_at = identity.joined_at  # F5.5 referral rules
    payments.finished_gigs = jobs.finished_gigs_any_role
    chat = build_chat(session_factory, payments.is_unlocked, safety.blocked_between)
    # F4.2: blocked people (either way) disappear from the feed, applicants and chat list.
    jobs.hidden_from = safety.hidden_from
    chat.hidden_from = safety.hidden_from
    notifications.hidden_from = safety.hidden_from  # no new-gig alerts across a block
    notifications.online = chat.is_online
    reviews = build_reviews(session_factory, jobs.rating_facts)
    stats = PublicStatsUpdater(identity, reviews, jobs)
    erasure = ErasureSaga(identity, jobs, chat, notifications, safety, media, reviews)
    bus = build_event_bus(
        identity, media, jobs, payments, chat, notifications, safety, stats, erasure
    )
    data_export = DataExporter(
        identity, trust, jobs, payments, chat, notifications, safety, media, reviews
    )
    # S4: handlers done per event live in ops.processed_events (shared by every worker,
    # kept across restarts); database blips count as short failures and are retried.
    bus.processed = SqlProcessedEvents(session_factory)
    bus.transient = is_transient_db
    return Container(
        sync_engine=engine,
        identity=identity,
        media=media,
        trust=trust,
        jobs=jobs,
        notifications=notifications,
        payments=payments,
        chat=chat,
        safety=safety,
        reviews=reviews,
        data_export=data_export,
        bus=bus,
        relay=SqlOutboxRelay(bus, session_factory, threads=relay_threads),
        partitions=PartitionMaintenance(session_factory),
        dead_letters=DeadLetters(bus, session_factory),
    )
