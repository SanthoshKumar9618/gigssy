"""Application composition root: the ONLY place where modules are connected to each other.

Modules may not import each other (import-linter, doc 2). Here, outside ``gigssy.modules``,
we build every module's services and plug one module's public gateway into another module's
port, e.g. Media's gateway into Trust's ``MediaLookup``, and Identity's badge handlers onto
the event bus that relays Trust's events. Both the API (``main.py``) and the worker use it.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from gigssy.modules.identity.infra.wiring import IdentityServices, build_identity
from gigssy.modules.media.infra.wiring import MediaServices, build_media
from gigssy.modules.notifications.application.dispatch import EventBus
from gigssy.modules.trust.infra.wiring import TrustServices, build_trust
from gigssy.shared.db import create_sync_db_engine, create_sync_session_factory
from gigssy.workers.relay import SqlOutboxRelay

if TYPE_CHECKING:
    from sqlalchemy import Engine

    from gigssy.config import Settings


@dataclass
class Container:
    sync_engine: Engine
    identity: IdentityServices
    media: MediaServices
    trust: TrustServices
    bus: EventBus
    relay: SqlOutboxRelay

    def dispose(self) -> None:
        self.sync_engine.dispose()


def build_event_bus(identity: IdentityServices) -> EventBus:
    """Doc 2 event table: who reacts to which event. Producers never know their consumers."""
    bus = EventBus()
    bus.subscribe("KycSubmitted", "identity.badge_in_review", identity.on_kyc_submitted)
    bus.subscribe("KycDecided", "identity.badge_from_kyc", identity.on_kyc_decided)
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
    bus = build_event_bus(identity)
    return Container(
        sync_engine=engine,
        identity=identity,
        media=media,
        trust=trust,
        bus=bus,
        relay=SqlOutboxRelay(bus, session_factory),
    )
