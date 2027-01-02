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

from gigssy.modules.admin.domain.system import Integration, Rules
from gigssy.modules.chat.infra.wiring import ChatServices, build_chat
from gigssy.modules.identity.application.deletion import UNDO_WINDOW
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION, decrypt_address
from gigssy.modules.identity.infra.wiring import IdentityServices, build_identity
from gigssy.modules.jobs.application.use_cases import ApplicantProfile
from gigssy.modules.jobs.domain.models import GigFilter, StartsWhen
from gigssy.modules.jobs.infra.drafts import KEEP_DAYS as DRAFT_DAYS
from gigssy.modules.jobs.infra.wiring import JobsServices, build_jobs
from gigssy.modules.maps.application.use_cases import MapsServices
from gigssy.modules.maps.domain.models import CellCount, JobFilter, JobPin
from gigssy.modules.maps.infra.wiring import build_maps
from gigssy.modules.media import MediaFactsDTO
from gigssy.modules.media.infra.wiring import MediaServices, build_media
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.modules.notifications.domain.models import NotificationPreferences
from gigssy.modules.notifications.infra.wiring import (
    NotificationsServices,
    build_notifications,
)
from gigssy.modules.payments.application.boosts import JobFacts
from gigssy.modules.payments.application.unlocks import ApplicationFacts
from gigssy.modules.payments.infra.wiring import PaymentsServices, build_payments
from gigssy.modules.reviews.domain.models import RATING_WINDOW
from gigssy.modules.reviews.infra.wiring import ReviewsServices, build_reviews
from gigssy.modules.safety.application.disputes import GigPeople
from gigssy.modules.safety.application.safety import (
    AUTO_HIDE_REPORTERS,
    BAN_AFTER,
    BAN_LENGTH,
    NO_SHOW_WINDOW,
    ChatLine,
    GigChat,
)
from gigssy.modules.safety.application.safety import WINDOW as REPORT_WINDOW
from gigssy.modules.safety.infra.wiring import SafetyServices, build_safety
from gigssy.modules.trust.api.router import REVIEW_URL_TTL_SECONDS
from gigssy.modules.trust.infra.kyc_providers import CashfreeKycConfig, build_kyc_provider
from gigssy.modules.trust.infra.wiring import TrustServices, build_trust
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.shared.kernel import DomainEvent, GeoPoint
from gigssy.shared.map_grid import CellRange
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
    maps: MapsServices
    data_export: DataExporter
    bus: EventBus
    relay: SqlOutboxRelay
    partitions: PartitionMaintenance
    dead_letters: DeadLetters
    rules: Rules  # the console's Settings page (6.10)
    integrations: list[Integration]  # and its System health page
    release: str

    def dispose(self) -> None:
        self.sync_engine.dispose()


@dataclass
class JobMapFromJobs:
    """Maps' ``JobMapReader`` port, answered by Jobs with the feed's own filters (maps M5)."""

    jobs: JobsServices

    def _wanted(self, only: JobFilter) -> GigFilter:
        when = StartsWhen(only.starts) if only.starts else None
        return self.jobs.wanted(only.categories, only.search, when, only.min_pay_paise)

    def counts(self, cells: CellRange, viewer: uuid.UUID, only: JobFilter) -> list[CellCount]:
        found = self.jobs.read.map_counts(cells, self._wanted(only), self.jobs.hidden(viewer))
        return [CellCount(*c) for c in found]

    def pins(
        self, cells: CellRange, viewer: uuid.UUID, only: JobFilter, limit: int
    ) -> list[JobPin]:
        found = self.jobs.read.map_pins(cells, self._wanted(only), self.jobs.hidden(viewer), limit)
        return [
            JobPin(
                job_id=p.job_id,
                title=p.title,
                category=p.category,
                pay_paise=p.pay_paise,
                pay_unit=p.pay_unit,
                urgency=p.urgency,
                area_label=p.area_label,
                approximate=GeoPoint(p.lat, p.lng),
            )
            for p in found
        ]


@dataclass
class IdentityBackedApplicantDirectory:
    """Jobs' ``ApplicantDirectory`` port (doc 6 customer-supplier: Jobs says what it needs).

    KYC / police come from Identity's badges, which Trust's decisions keep current.
    ``suspended`` is Identity's status or an active suspension in Safety.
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
            # The status alone would say "no" while a deletion is pending: ask Safety too.
            suspended=badges.suspended or self.safety.is_suspended(user_id),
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


def _gig_people_from_jobs(jobs: JobsServices) -> Callable[[uuid.UUID], GigPeople | None]:
    """Safety asks who was on a gig; Jobs answers with its public DTO."""

    def lookup(job_id: uuid.UUID) -> GigPeople | None:
        people = jobs.gig_people(job_id)
        return None if people is None else GigPeople(*people)

    return lookup


def _gig_chat_from_chat(chat: ChatServices) -> GigChat:
    """Safety shows an admin the chat behind a report; Chat reads its own tables."""

    def lookup(job_id: uuid.UUID, a: uuid.UUID, b: uuid.UUID) -> tuple[list[ChatLine], bool]:
        rows, older = chat.between_on_gig(job_id, a, b)
        lines = [
            ChatLine(m.id, m.sender_id, m.kind == "system", m.body, m.created_at) for m in rows
        ]
        return lines, older

    return lookup


def _job_facts_from_jobs(jobs: JobsServices) -> Callable[[uuid.UUID], JobFacts | None]:
    """Payments' JobFacts port (boosts, BR-18), answered by Jobs."""

    def lookup(job_id: uuid.UUID) -> JobFacts | None:
        f = jobs.job_facts(job_id)
        if f is None:
            return None
        return JobFacts(
            f.job_id,
            f.client_id,
            f.status,
            f.category,
            f.starts_at,
            f.ends_at,
            f.public_from,
            f.hidden,
        )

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


ERASURE_STEPS = ["identity", "jobs", "chat", "notifications", "safety", "media", "reviews", "trust"]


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
    trust: TrustServices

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
            "trust": self.trust.erase_user,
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
    bus.subscribe("SavedGigSoon", "notifications.saved_gig_soon", notifications.on_saved_gig_soon)
    bus.subscribe("JobChanged", "notifications.job_changed", notifications.on_job_changed)
    bus.subscribe("JobCancelled", "notifications.job_cancelled", notifications.on_job_cancelled)
    bus.subscribe(
        "ApplicationWithdrawn",
        "notifications.worker_withdrew",
        notifications.on_application_withdrawn,
    )
    bus.subscribe(
        "ApplicationDeclined", "notifications.declined", notifications.on_application_declined
    )
    bus.subscribe("JobFilled", "notifications.gig_full", notifications.on_job_filled)
    bus.subscribe("GigSoon", "notifications.gig_soon", notifications.on_gig_soon)
    bus.subscribe("PlanPaid", "notifications.plan_paid", notifications.on_plan_paid)
    bus.subscribe("ReferralRewarded", "notifications.free_days", notifications.on_referral_rewarded)
    bus.subscribe("RatingSubmitted", "notifications.rated", notifications.on_rating_submitted)
    bus.subscribe("UserReinstated", "notifications.account_open", notifications.on_user_reinstated)
    bus.subscribe("GigInvited", "notifications.gig_invite", notifications.on_gig_invited)
    bus.subscribe("WorkerArrived", "notifications.arrived", notifications.on_worker_arrived)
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
    bus.subscribe(
        "ContactChanged", "notifications.contact_changed", notifications.on_contact_changed
    )
    bus.subscribe("ContactChanged", "identity.contact_notice", identity.on_contact_changed)
    bus.subscribe(
        "StaffSecondStepChanged", "notifications.second_step", notifications.on_second_step_changed
    )
    bus.subscribe(
        "StaffSecondStepChanged", "identity.second_step_notice", identity.on_second_step_changed
    )
    bus.subscribe("UserWarned", "notifications.account_warning", notifications.on_user_warned)
    # Phase 4b: ratings, profile numbers, BR-15 no-shows
    bus.subscribe("RatingSubmitted", "identity.rating_summary", stats.on_rating_submitted)
    bus.subscribe("RatingModerated", "identity.rating_summary", stats.on_rating_submitted)
    bus.subscribe("GigCompleted", "identity.jobs_done", stats.on_gig_completed)
    bus.subscribe("GigCompleted", "notifications.rate_gig", notifications.on_gig_completed)
    bus.subscribe("GigCompleted", "payments.referral_reward", payments.on_gig_completed)
    # A6: staff put a gig right. The workers' "gigs done" is counted again from the records.
    bus.subscribe("GigReopened", "identity.jobs_done", stats.on_gig_completed)
    bus.subscribe("GigReopened", "notifications.gig_reopened", notifications.on_gig_reopened)
    bus.subscribe(
        "ProfilePartsRemoved", "notifications.profile_removed", notifications.on_profile_removed
    )
    bus.subscribe("GigHidden", "notifications.gig_hidden", notifications.on_gig_hidden)
    bus.subscribe("GigShown", "notifications.gig_shown", notifications.on_gig_shown)
    bus.subscribe(
        "ClientNoShowCounted", "notifications.client_no_show", notifications.on_client_no_show
    )
    bus.subscribe("NoShowRecorded", "safety.no_show_policy", safety.on_no_show_recorded)
    bus.subscribe("NoShowRecorded", "notifications.no_show", notifications.on_no_show_recorded)
    bus.subscribe("ApplyBanned", "notifications.apply_banned", notifications.on_apply_banned)
    bus.subscribe("NoShowVoided", "notifications.no_show_voided", notifications.on_no_show_voided)
    # Redesign 6.2: cases about a gig. Staff answers reach the person as an inbox item.
    bus.subscribe("DisputeReplied", "notifications.case_reply", notifications.on_dispute_replied)
    bus.subscribe("DisputeDecided", "notifications.case_decided", notifications.on_dispute_decided)
    bus.subscribe("DisputeNoticeSent", "notifications.case_notice", notifications.on_dispute_notice)
    # B5: paid boosts (BR-18): Payments -> Jobs (URGENT stamp) -> Notifications (re-alert)
    bus.subscribe("JobBoosted", "jobs.apply_boost", jobs.on_job_boosted)
    bus.subscribe("JobPromoted", "notifications.boost_alert", notifications.on_job_promoted)
    bus.subscribe("JobPromoted", "notifications.boost_on", notifications.on_boost_started)
    # Phase 4d: DPDP erasure, one handler per module (each one a completion flag)
    for step in ERASURE_STEPS:
        bus.subscribe("AccountErasureDue", f"erase.{step}", erasure.handler(step))
    bus.subscribe(
        "ContactUnlocked", "notifications.unlock_granted", notifications.on_contact_unlocked
    )
    bus.subscribe("KycSubmitted", "identity.badge_in_review", identity.on_kyc_submitted)
    bus.subscribe("KycDecided", "identity.badge_from_kyc", identity.on_kyc_decided)
    bus.subscribe("KycDecided", "payments.referral_on_id", payments.on_kyc_decided)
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


def platform_rules(settings: Settings) -> Rules:
    """Read from the constants the modules enforce, so the page can't drift from the code."""
    return Rules(
        no_show_limit=BAN_AFTER,
        no_show_window_days=NO_SHOW_WINDOW.days,
        apply_pause_days=BAN_LENGTH.days,
        auto_hide_reporters=AUTO_HIDE_REPORTERS,
        auto_hide_window_hours=int(REPORT_WINDOW.total_seconds() // 3600),
        kyc_image_seconds=REVIEW_URL_TTL_SECONDS,
        rating_window_hours=int(RATING_WINDOW.total_seconds() // 3600),
        default_alert_km=NotificationPreferences.job_alert_radius_km,
        draft_days=DRAFT_DAYS,
        deletion_undo_days=UNDO_WINDOW.days,
        terms_version=LEGAL_VERSION,
        min_app_version=settings.min_app_version,
        code_channel=settings.otp_channel,
        support_email=settings.support_email or None,
        support_phone=settings.support_phone or None,
        support_reply_hours=settings.support_reply_hours or None,
    )


def integrations(s: Settings) -> list[Integration]:
    """Names and states only, never a key. Test keys count as "test": they move no money and
    check nobody's real ID."""
    payments_live = (s.payment_gateway == "razorpay" and "_live_" in s.razorpay_key_id) or (
        s.payment_gateway == "cashfree" and s.cashfree_pg_env == "production"
    )
    codes = s.email_provider if s.otp_channel == "email" else s.sms_provider
    kyc_live = s.kyc_provider == "cashfree" and s.cashfree_kyc_env == "production"
    maps = "graphhopper" in (s.map_geocoding_provider, s.map_routing_provider)
    return [
        Integration("payments", s.payment_gateway, "live" if payments_live else "test"),
        Integration("codes", codes, "test" if codes == "console" else "live"),
        Integration("push", s.push_provider, "test" if s.push_provider == "console" else "live"),
        Integration(
            "storage", s.storage_backend, "test" if s.storage_backend == "local" else "live"
        ),
        Integration(
            "id_check",
            s.kyc_provider,
            "off" if s.kyc_provider == "none" else "live" if kyc_live else "test",
        ),
        Integration("maps", "graphhopper" if maps else "none", "live" if maps else "off"),
        Integration("redis", "redis", "live" if s.redis_url else "off"),
        Integration("error_tracking", "sentry", "live" if s.sentry_dsn else "off"),
    ]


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
                identity_pepper=settings.phone_pepper,
            )
            if settings.kyc_provider == "cashfree"
            else None,
        ),
        kyc_return_url=settings.kyc_return_url,
        kyc_app_link=settings.kyc_app_link,
        police_checks=settings.police_checks_enabled,
    )
    identity.verified_name = trust.verified_name  # "name on ID" on the console's user page
    safety = build_safety(session_factory)
    identity.is_suspended = safety.is_suspended
    identity.suspended_by_staff = safety.suspended_by_staff
    identity.evidence_about = safety.evidence_about  # what keeps an erasure waiting
    jobs = build_jobs(
        settings, session_factory, IdentityBackedApplicantDirectory(identity, safety), media.gateway
    )
    safety.gig_labels = jobs.gig_labels  # titles in the staff no-show list and in cases
    safety.gig_parties = _gig_people_from_jobs(jobs)  # who may open a case about a gig
    notifications = build_notifications(
        settings,
        session_factory,
        identity.job_alert_audience,
        push_tokens=identity.devices.push_tokens,
        forget_token=identity.devices.forget_token,
    )
    payments = build_payments(
        settings,
        session_factory,
        _facts_from_jobs(jobs),
        phone_of=identity.phone_for_payment,
        jobs=_job_facts_from_jobs(jobs),
    )
    payments.joined_at = identity.joined_at  # F5.5 referral rules
    payments.finished_gigs = jobs.finished_gigs_any_role
    payments.is_suspended = safety.is_suspended
    payments.id_approved = identity.id_approved  # referrals count on a checked ID
    jobs.may_apply = payments.may_apply  # a plan is needed to apply
    payments.gig_labels = jobs.gig_labels  # titles on the Money page
    chat = build_chat(session_factory, payments.is_unlocked, safety.blocked_between)
    # F4.2: blocked people (either way) disappear from the feed, applicants and chat list.
    jobs.hidden_from = safety.hidden_from
    chat.hidden_from = safety.hidden_from
    chat.is_suspended = safety.is_suspended
    safety.gig_chat = _gig_chat_from_chat(chat)
    notifications.hidden_from = safety.hidden_from  # no new-gig alerts across a block
    notifications.online = chat.is_online
    notifications.name_of = identity.display_name_of
    identity.online_now = chat.online_now
    notifications.city_audience = identity.audience
    notifications.city_audience_size = identity.audience_size
    notifications.is_active_user = identity.is_active
    reviews = build_reviews(session_factory, jobs.rating_facts)
    jobs.five_stars = reviews.five_stars_from  # favourites who can be invited first (6.8)
    jobs.is_rated = reviews.rated  # a rated gig can't be put back (A6)
    jobs.ratings_received = reviews.received_by  # "your performance" (6.9)
    jobs.no_show_count = safety.no_show_count
    jobs.free_today = notifications.free_today  # the green dot (6.9)
    identity.free_today = notifications.free_today
    stats = PublicStatsUpdater(identity, reviews, jobs)
    erasure = ErasureSaga(identity, jobs, chat, notifications, safety, media, reviews, trust)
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
        maps=build_maps(
            settings, session_factory, LEGAL_VERSION, JobMapFromJobs(jobs), jobs.destination_for
        ),
        data_export=data_export,
        bus=bus,
        relay=SqlOutboxRelay(bus, session_factory, threads=relay_threads),
        partitions=PartitionMaintenance(session_factory),
        dead_letters=DeadLetters(bus, session_factory),
        rules=platform_rules(settings),
        integrations=integrations(settings),
        release=settings.release,
    )
