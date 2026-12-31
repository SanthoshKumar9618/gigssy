"""FastAPI application factory mounting all modular-monolith routers."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import TypedDict

import structlog
from anyio import to_thread
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from gigssy.composition import build_container
from gigssy.config import Settings, get_settings
from gigssy.modules.admin.api.diagnostics_router import router as admin_diagnostics_router
from gigssy.modules.admin.api.excel_router import router as admin_excel_router
from gigssy.modules.admin.api.pages_router import router as admin_pages_router
from gigssy.modules.admin.api.router import router as admin_router
from gigssy.modules.chat.api.admin_router import admin_router as chat_admin_router
from gigssy.modules.chat.api.router import router as chat_router
from gigssy.modules.chat.infra.realtime import PgNotifyBridge
from gigssy.modules.identity.api.admin_router import admin_router as identity_admin_router
from gigssy.modules.identity.api.router import router as identity_router
from gigssy.modules.identity.api.second_step_router import second_step_router
from gigssy.modules.identity.application.use_cases import LEGAL_VERSION
from gigssy.modules.jobs.api.admin_router import admin_router as jobs_admin_router
from gigssy.modules.jobs.api.router import router as jobs_router
from gigssy.modules.maps.api.admin_router import admin_router as maps_admin_router
from gigssy.modules.maps.api.router import router as maps_router
from gigssy.modules.media.api.router import router as media_router
from gigssy.modules.notifications.api.admin_router import admin_router as messages_admin_router
from gigssy.modules.notifications.api.router import router as notifications_router
from gigssy.modules.payments.api.admin_router import admin_router as payments_admin_router
from gigssy.modules.payments.api.router import router as payments_router
from gigssy.modules.payments.domain.models import GatewayUnavailable
from gigssy.modules.reviews.api.admin_router import admin_router as reviews_admin_router
from gigssy.modules.reviews.api.router import router as reviews_router
from gigssy.modules.safety.api.router import admin_router as safety_admin_router
from gigssy.modules.safety.api.router import router as safety_router
from gigssy.modules.trust.api.router import admin_router as trust_admin_router
from gigssy.modules.trust.api.router import router as trust_router
from gigssy.shared.cities import SqlCities
from gigssy.shared.db import (
    check_db_ready,
    create_async_db_engine,
    create_session_factory,
    database_label,
)
from gigssy.shared.errors import problem_from_error
from gigssy.shared.kernel import DomainError
from gigssy.shared.meta_cache import PublicMeta, SharedCache, etag_for, matches
from gigssy.shared.observability import (
    RequestLogMiddleware,
    configure_logging,
    init_error_tracking,
)
from gigssy.shared.rate_limit import RateLimitMiddleware, RedisCounter
from gigssy.shared.resilience import CircuitOpen
from gigssy.shared.schema_version import code_revisions, database_revision, is_ahead, schema_problem

PAYMENT_RETRY_AFTER_SECONDS = 60

log = structlog.get_logger(__name__)


def _parse_semver(version: str) -> tuple[int, ...]:
    parts: list[int] = []
    for token in version.split(".")[:3]:
        digits = "".join(ch for ch in token if ch.isdigit())
        parts.append(int(digits or "0"))
    return tuple(parts)


class DocsUrls(TypedDict):
    docs_url: str | None
    redoc_url: str | None
    openapi_url: str | None


def docs_urls(cfg: Settings) -> DocsUrls:
    """Swagger UI, ReDoc and the OpenAPI JSON only in local/test. In staging and production
    they would publish a map of every route, the admin API included, to anyone (10 Dec 2026
    audit). The contract export still works: it calls ``app.openapi()`` directly."""
    if cfg.is_dev:
        return {"docs_url": "/docs", "redoc_url": "/redoc", "openapi_url": "/openapi.json"}
    return {"docs_url": None, "redoc_url": None, "openapi_url": None}


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build and wire the Gigssy FastAPI application."""
    cfg = settings or get_settings()
    cfg.assert_safe_for_environment()  # refuse dev secrets / console SMS outside local+test
    if cfg.app_env != "test":  # tests keep pytest's own log capture
        configure_logging(cfg.log_format)
        init_error_tracking(cfg.sentry_dsn, cfg.app_env, release=cfg.release or None)
    # Creating engines does not connect; each pool opens connections on first use.
    engine = create_async_db_engine(cfg.database_url)
    session_factory = create_session_factory(engine)
    container = build_container(cfg)

    async def _say_schema_state() -> None:
        """One line at startup: is this database migrated for this code? (Not fatal: the
        API still starts so /healthz answers; /readyz stays 503 while it is behind.)"""
        try:
            rev = await database_revision(session_factory)
        except Exception:
            return  # database down: /readyz reports that
        problem = schema_problem(rev, code_revisions())
        if problem:
            log.warning(f"[gigssy] schema: {problem}")
        elif is_ahead(rev, code_revisions()):
            log.info(f"[gigssy] schema: {rev} is newer than this code (rolling deploy?)")
        else:
            log.info(f"[gigssy] schema: up to date ({rev})")

    @asynccontextmanager
    async def lifespan(this_app: FastAPI) -> AsyncIterator[None]:
        # Say which database this API uses (host only, never the password): a window without
        # the Supabase DATABASE_URL silently uses the local one, and logins then fail with 401.
        log.info(f"[gigssy] database: {database_label(cfg.database_url)}")
        await _say_schema_state()
        # FastAPI runs our sync endpoints in this thread pool (40 by default).
        to_thread.current_default_thread_limiter().total_tokens = cfg.api_threads
        # Live chat: LISTEN for committed messages and forward them to this instance's sockets.
        bridge = PgNotifyBridge(cfg.database_direct_url or cfg.database_url, container.chat.hub)
        await bridge.start()
        yield
        await bridge.stop()
        if this_app.state.rate_counter is not None:
            await this_app.state.rate_counter.close()
        await engine.dispose()
        container.dispose()

    app = FastAPI(
        title="Gigssy API",
        version="0.1.0",
        description="Hyperlocal same-day gig marketplace modular monolith",
        lifespan=lifespan,
        **docs_urls(cfg),
    )
    app.state.db_engine = engine
    app.state.db_session_factory = session_factory
    app.state.container = container
    app.state.identity = container.identity
    app.state.trusted_proxy_hops = cfg.trusted_proxy_hops  # shared.auth.client_ip
    app.state.client_ip_header = cfg.client_ip_header
    app.state.media = container.media
    app.state.trust = container.trust
    app.state.jobs = container.jobs
    app.state.notifications = container.notifications
    app.state.payments = container.payments
    app.state.chat = container.chat
    app.state.safety = container.safety
    app.state.reviews = container.reviews
    app.state.maps = container.maps
    app.state.token_verifier = container.identity.tokens  # used by shared.auth
    app.state.staff_roles = container.identity.staff_roles  # the same
    app.state.second_step_required = container.identity.second_step_required  # the same (A5)
    app.state.second_step_passed = container.identity.second_step_passed
    # S7: shared counters in Redis; None = no general limits (local dev without Redis).
    app.state.rate_counter = RedisCounter(cfg.redis_url) if cfg.redis_url else None

    # Added before CORS = runs inside it, so a 429 still carries CORS headers for the console.
    app.add_middleware(RateLimitMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "X-Export-Rows"],  # Excel downloads
    )

    @app.middleware("http")
    async def enforce_min_app_version(request: Request, call_next: object) -> JSONResponse:
        client_ver = request.headers.get("X-App-Version")
        if client_ver and _parse_semver(client_ver) < _parse_semver(cfg.min_app_version):
            return JSONResponse(
                status_code=426,
                content={
                    "type": "https://api.gigssy.com/errors/upgrade_required",
                    "title": "Upgrade Required",
                    "status": 426,
                    "code": "UPGRADE_REQUIRED",
                    "detail": f"Minimum supported app version is {cfg.min_app_version}",
                },
            )
        return await call_next(request)  # type: ignore[operator, no-any-return]

    # Added last = runs first: every request, even one refused above, gets an id and a line.
    app.add_middleware(RequestLogMiddleware)

    @app.exception_handler(DomainError)
    async def handle_domain_error(_: Request, exc: DomainError) -> JSONResponse:
        problem = problem_from_error(exc)
        reason = getattr(exc, "reason", "")
        if cfg.is_dev and reason:
            # Local dev only: say why a sign-in failed and which database was asked. The
            # response stays the same for every reason, so nobody can probe accounts.
            print(
                f"[DEV] {problem.status} {problem.code}: {reason} "
                f"(database: {database_label(cfg.database_url)})",
                flush=True,
            )
        return JSONResponse(
            status_code=problem.status,
            content=problem.to_dict(),
            media_type="application/problem+json",
        )

    @app.exception_handler(GatewayUnavailable)
    @app.exception_handler(CircuitOpen)
    async def handle_payment_unavailable(_: Request, exc: Exception) -> JSONResponse:
        """Doc 5: a gateway outage or open breaker is 503 PAYMENT_UNAVAILABLE, never a 500."""
        return JSONResponse(
            status_code=503,
            content={
                "type": "https://api.gigssy.com/errors/payment_unavailable",
                "title": "Payment Unavailable",
                "status": 503,
                "code": "PAYMENT_UNAVAILABLE",
                "detail": "Payments are busy, try again in a minute",
            },
            media_type="application/problem+json",
            headers={"Retry-After": str(PAYMENT_RETRY_AFTER_SECONDS)},
        )

    @app.get("/healthz", tags=["ops"])
    def healthz() -> dict[str, str]:
        return {"status": "ok", "env": cfg.app_env}

    @app.get("/readyz", tags=["ops"])
    async def readyz() -> JSONResponse:
        """Doc 9: Cloud Run startup probe. Ready only when Postgres answers SELECT 1 AND its
        schema is not behind this code (else every request touching a new column fails)."""
        try:
            await check_db_ready(session_factory)
            rev = await database_revision(session_factory)
        except Exception as exc:  # any driver/network error means "not ready"
            log.warning("readyz.database_unreachable", error=type(exc).__name__)
            return JSONResponse(
                status_code=503,
                content={"status": "not_ready", "checks": {"database": "unreachable"}},
            )
        problem = schema_problem(rev, code_revisions())
        if problem:
            log.warning("readyz.schema_behind", database_revision=rev)
            return JSONResponse(
                status_code=503,
                content={
                    "status": "not_ready",
                    "checks": {"database": "ok", "schema": "behind"},
                    "detail": problem,
                },
            )
        return JSONResponse(
            content={"status": "ready", "checks": {"database": "ok", "schema": "ok"}}
        )

    cities = SqlCities(container.identity.session_factory)
    revisions = code_revisions()
    # S8: the database part of /v1/meta, shared by all API copies through Redis.
    app.state.public_meta = PublicMeta(
        lambda: {
            "cities": cities.public_list(),
            "categories": container.payments.public_categories(),
            # The three worker plans with their prices and the free days.
            "plan": container.payments.public_plan(),
        },
        SharedCache(cfg.redis_url) if cfg.redis_url else None,
        version=revisions.head if revisions else "none",
    )

    @app.get("/v1/meta", tags=["kernel"], response_model=dict[str, object])
    def meta(request: Request) -> Response:
        """App start-up data. Categories come from the database (admins manage them in the
        console): the active ones, in the admin's order. The plans come with their prices, so the
        app always shows what the gateway will charge.

        Cached for up to a minute and cleared when an admin changes prices, categories or
        the plan (S8). ``ETag`` + ``If-None-Match``: an unchanged answer is ``304`` with no body."""
        body = {
            "min_app_version": cfg.min_app_version,
            **app.state.public_meta.catalog(),
            # Where sign-up / sign-in / reset codes go: "email" until SMS (DLT) is approved.
            # phone_widget: the app may prove a mobile number with the MSG91 widget.
            "auth": {"code_channel": cfg.otp_channel, "phone_widget": cfg.msg91_widget},
            # M6a: once this is set, the posting form tells clients who can see the address.
            # Sent as soon as it is planned, so no client posts under the old promise.
            "address_visible_from": cfg.address_visible_from
            and cfg.address_visible_from.isoformat(),
            # Help page (6.2). null = not set up yet: the app shows nothing, never a made-up one.
            "support": {
                "email": cfg.support_email or None,
                "phone": cfg.support_phone or None,
                "reply_hours": cfg.support_reply_hours or None,
            },
            # Play + DPDP: the texts people accept, and the no-app deletion page.
            "legal": {
                "version": LEGAL_VERSION,
                "terms_url": f"{cfg.public_web_url}/terms",
                "privacy_url": f"{cfg.public_web_url}/privacy",
                "delete_account_url": f"{cfg.public_web_url}/delete-account",
            },
        }
        tag = etag_for(body)
        # Same for everyone, so shared caches may keep it; "no-cache" = ask again each time
        # (cheap: a 304 has no body), so a price change is never served stale from a phone.
        headers = {"ETag": tag, "Cache-Control": "public, no-cache"}
        if matches(request.headers.get("if-none-match"), tag):
            return Response(status_code=304, headers=headers)
        return JSONResponse(body, headers=headers)

    for router in (
        identity_router,
        trust_router,
        media_router,
        jobs_router,
        payments_router,
        chat_router,
        reviews_router,
        safety_router,
        notifications_router,
        maps_router,
    ):
        app.include_router(router, prefix="/v1")

    app.include_router(admin_router)
    app.include_router(admin_excel_router)  # /admin/v1/excel/* (.xlsx downloads)
    app.include_router(admin_pages_router)  # /admin/v1/health|rules|boosts|growth|signals|feedback
    app.include_router(admin_diagnostics_router)  # TEMPORARY: /internal/diagnostics/outbound-ip
    app.include_router(reviews_admin_router)  # /admin/v1/ratings/{id}/moderation
    app.include_router(trust_admin_router)  # /admin/v1/kyc/*, /admin/v1/police-checks/*
    app.include_router(maps_admin_router)  # /admin/v1/maps/usage
    app.include_router(jobs_admin_router)  # /admin/v1/jobs/*
    app.include_router(identity_admin_router)  # /admin/v1/users (search, detail)
    app.include_router(messages_admin_router)  # /admin/v1/announcements, users/{id}/messages
    app.include_router(chat_admin_router)  # /admin/v1/presence (online, last seen)
    app.include_router(second_step_router)  # /admin/v1/second-step (authenticator code)
    app.include_router(payments_admin_router)  # /admin/v1/orders|refunds|webhooks|ledger
    app.include_router(safety_admin_router)  # /admin/v1/reports, users/{id}/suspend
    return app


app = create_app()
