"""Application composition root: the ONLY place where modules are connected to each other.

Modules may not import each other (import-linter, doc 2). Here, outside ``gigssy.modules``,
we build every module's services and plug one module's public gateway into another module's
port, e.g. Media's gateway into Trust's ``MediaLookup``, and Identity's badge handlers onto
the event bus that relays Trust's events. Both the API (``main.py``) and the worker use it.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING

from gigssy.modules.chat.infra.wiring import ChatServices, build_chat
from gigssy.modules.identity.infra.wiring import IdentityServices, build_identity
from gigssy.modules.jobs.application.use_cases import ApplicantProfile
from gigssy.modules.jobs.infra.wiring import JobsServices, build_jobs
from gigssy.modules.media.infra.wiring import MediaServices, build_media
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.modules.notifications.infra.wiring import (
    NotificationsServices,
    build_notifications,
)
from gigssy.modules.payments.application.unlocks import ApplicationFacts
from gigssy.modules.payments.infra.wiring import PaymentsServices, build_payments
from gigssy.modules.safety.infra.wiring import SafetyServices, build_safety
from gigssy.modules.trust.infra.wiring import TrustServices, build_trust
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.workers.maintenance import PartitionMaintenance
from gigssy.workers.relay import DeadLetters, SqlOutboxRelay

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
        )


def _facts_from_jobs(jobs: JobsServices) -> Callable[[uuid.UUID], ApplicationFacts | None]:
    """Payments' ApplicationFacts port, answered by Jobs (customer-supplier, doc 6)."""

    def lookup(application_id: uuid.UUID) -> ApplicationFacts | None:
        f = jobs.application_facts(application_id)
        if f is None:
            return None
        return ApplicationFacts(
            f.application_id, f.job_id, f.freelancer_id, f.status, f.category, f.city_code
        )

    return lookup


def build_event_bus(
    identity: IdentityServices,
    media: MediaServices,
    jobs: JobsServices,
    payments: PaymentsServices,
    chat: ChatServices,
    notifications: NotificationsServices,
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
    bus.subscribe(
        "ContactUnlocked", "notifications.unlock_granted", notifications.on_contact_unlocked
    )
    bus.subscribe("KycSubmitted", "identity.badge_in_review", identity.on_kyc_submitted)
    bus.subscribe("KycDecided", "identity.badge_from_kyc", identity.on_kyc_decided)
    bus.subscribe("KycDecided", "media.kyc_retention", media.on_kyc_decided)
    bus.subscribe(
        "PoliceCheckDecided", "identity.badge_from_police", identity.on_police_check_decided
    )
    return bus


def build_container(settings: Settings) -> Container:
    engine = create_sync_db_engine(settings.database_url)
    session_factory = create_sync_session_factory(engine)
    identity = build_identity(settings, session_factory)
    media = build_media(settings, session_factory)
    trust = build_trust(session_factory, media=media.gateway)
    safety = build_safety(session_factory)
    jobs = build_jobs(
        settings, session_factory, IdentityBackedApplicantDirectory(identity, safety), media.gateway
    )
    notifications = build_notifications(settings, session_factory, identity.job_alert_audience)
    payments = build_payments(settings, session_factory, _facts_from_jobs(jobs))
    chat = build_chat(session_factory, payments.is_unlocked, safety.blocked_between)
    notifications.online = chat.is_online
    bus = build_event_bus(identity, media, jobs, payments, chat, notifications)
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
        bus=bus,
        relay=SqlOutboxRelay(bus, session_factory),
        partitions=PartitionMaintenance(session_factory),
        dead_letters=DeadLetters(bus, session_factory),
    )
