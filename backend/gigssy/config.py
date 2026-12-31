"""12-factor application configuration loaded from environment variables."""

from __future__ import annotations

import base64
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path

from gigssy.shared.links import is_kyc_return_page


def _load_dotenv_if_present() -> None:
    """Populate missing env vars from backend/.env in local dev without overriding real env."""
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


DEV_ENVS = frozenset({"local", "test"})

SERVER_ENVS = frozenset({"staging", "production"})

DB_TARGETS = frozenset({"local", "supabase"})


class InsecureConfiguration(RuntimeError):
    """A development default or a weak secret was configured outside local/test."""


def on_railway(env: Mapping[str, str]) -> bool:
    """Railway sets these variables in every container it runs."""
    return any(env.get(k) for k in ("RAILWAY_ENVIRONMENT_NAME", "RAILWAY_PROJECT_ID"))


def resolve_app_env(env: Mapping[str, str]) -> str:
    """APP_ENV; missing means ``local``, but only on a developer's machine. On Railway that
    default would put the dev secrets, the fake payment gateway and /docs on the internet."""
    value = env.get("APP_ENV", "").strip().lower()
    if on_railway(env) and value not in SERVER_ENVS:
        raise InsecureConfiguration("Set APP_ENV to 'staging' or 'production' on Railway.")
    if value and value not in DEV_ENVS | SERVER_ENVS:
        raise InsecureConfiguration("APP_ENV must be local, test, staging or production.")
    return value or "local"


def positive_int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = env.get(name, "").strip()
    if not raw:
        return default
    if not raw.isdecimal() or int(raw) < 1:
        raise ValueError(f"{name} must be a whole number of 1 or more")
    return int(raw)


def resolve_db_pool_max(env: Mapping[str, str], api_threads: int) -> int:
    """A request can hold one connection and need a second (applying to a gig, opening a
    chat). If every thread held one and none were left, all would wait for each other, so the
    pool must be larger than the number of threads."""
    pool = positive_int(env, "DB_POOL_MAX", api_threads + 2)
    if pool <= api_threads:
        raise ValueError(f"DB_POOL_MAX must be more than API_THREADS ({api_threads})")
    return pool


def resolve_direct_database_url(env: Mapping[str, str]) -> str:
    """DATABASE_DIRECT_URL: the database without a connection pooler, for LISTEN (live chat),
    which a transaction pooler drops. '' = use DATABASE_URL. Ignored for DB_TARGET=supabase,
    where it would listen on a different database from the one messages are written to."""
    if env.get("DB_TARGET", "").strip().lower() == "supabase":
        return ""
    return normalize_database_url(env.get("DATABASE_DIRECT_URL", "").strip())


def resolve_log_format(env: Mapping[str, str]) -> str:
    """LOG_FORMAT: "json" (one object per line, searchable) is the default on a server,
    "text" (readable) on a developer's machine."""
    value = env.get("LOG_FORMAT", "").strip().lower()
    if value not in ("", "json", "text"):
        raise ValueError("LOG_FORMAT must be 'json' or 'text'")
    if value:
        return value
    server = on_railway(env) or env.get("APP_ENV", "").strip().lower() in SERVER_ENVS
    return "json" if server else "text"


def resolve_client_ip_header(env: Mapping[str, str]) -> str:
    """Which header holds the caller's address ('' = none). Railway's edge overwrites
    X-Real-IP on every request, so it is the default there. Only turn it on behind a proxy
    that always sets it: otherwise callers could write any address themselves."""
    value = env.get("CLIENT_IP_HEADER", "").strip().lower()
    if value not in ("", "x-real-ip"):
        raise ValueError("CLIENT_IP_HEADER must be empty or 'x-real-ip'")
    hops_set = env.get("TRUSTED_PROXY_HOPS", "0").strip() not in ("", "0")
    if not value and on_railway(env) and not hops_set:
        return "x-real-ip"
    return value


class DatabaseConfigError(RuntimeError):
    """DB_TARGET / DATABASE_URL / SUPABASE_DATABASE_URL can't be used as written."""


def check_supabase_pooler_url(database_url: str) -> None:
    """Supabase's pooler (Supavisor) serves many projects on one host, so it finds yours
    from the user name: it must be ``postgres.<project-ref>`` (the "tenant id"). Plain
    ``postgres`` fails at the first query with "Tenant or user not found"; say so up front.
    Port 6543 (transaction mode) breaks LISTEN/NOTIFY (live chat): use 5432 (session mode).
    Messages never include the password or the project ref."""
    from urllib.parse import urlsplit

    parts = urlsplit(database_url.replace("+asyncpg", "").replace("+psycopg", ""))
    host = parts.hostname or ""
    if not host.endswith(".pooler.supabase.com"):
        return
    user = parts.username or ""
    name, _, tenant = user.partition(".")
    if name != "postgres" or not tenant:
        raise DatabaseConfigError(
            "Supabase pooler URL needs the user 'postgres.<project-ref>' (the tenant id), "
            "e.g. postgresql+asyncpg://postgres.<project-ref>:<password>@"
            f"{host}:5432/postgres?ssl=require. Copy it from Supabase -> Connect -> Session pooler."
        )
    if parts.port == 6543:
        raise DatabaseConfigError(
            "Supabase pooler port 6543 is transaction mode: live chat (LISTEN/NOTIFY) can't "
            "work there. Use port 5432 (Session pooler)."
        )


def normalize_database_url(url: str) -> str:
    """Hosts such as Railway give ``postgresql://...``. The async engine needs the driver in
    the name (``+asyncpg``), and asyncpg calls the TLS option ``ssl``, not ``sslmode``."""
    for prefix in ("postgresql://", "postgres://"):
        if url.startswith(prefix):
            url = "postgresql+asyncpg://" + url[len(prefix) :]
    if url.startswith("postgresql+asyncpg://"):
        url = url.replace("?sslmode=", "?ssl=").replace("&sslmode=", "&ssl=")
    return url


def resolve_database_url(env: Mapping[str, str]) -> str:
    """Pick the database from DB_TARGET: ``local`` (default) -> DATABASE_URL,
    ``supabase`` -> SUPABASE_DATABASE_URL. One word switches every process (API, worker,
    Alembic, seed tools) in that window, instead of copying a URL with a password around."""
    target = env.get("DB_TARGET", "local").strip().lower() or "local"
    if target not in DB_TARGETS:
        raise DatabaseConfigError(f"DB_TARGET={target!r}: use 'local' or 'supabase'.")
    if target == "supabase":
        url = env.get("SUPABASE_DATABASE_URL", "").strip()
        if not url:
            raise DatabaseConfigError(
                "DB_TARGET=supabase but SUPABASE_DATABASE_URL is not set in backend/.env."
            )
    else:
        url = env.get("DATABASE_URL", "").strip()
        if not url:
            if on_railway(env) or env.get("APP_ENV", "").strip().lower() in SERVER_ENVS:
                raise DatabaseConfigError("DATABASE_URL is not set on this server.")
            url = "postgresql+asyncpg://gigssy:gigssy@localhost:5432/gigssy"
    url = normalize_database_url(url)
    check_supabase_pooler_url(url)
    return url


# Development-only secrets. They make `docker compose up` work offline, and are refused
# outside DEV_ENVS so a misconfigured staging/prod never runs on publicly known keys.
_DEV_JWT_SECRET = "dev-only-jwt-secret-change-me-32+bytes"
_DEV_PHONE_PEPPER = "dev-only-phone-pepper-change-me"
_DEV_PII_KEY = "ZGV2LW9ubHktcGlpLWtleS0zMi1ieXRlcy0hISEhISE="  # base64 of 32 dev bytes
_DEV_WEBHOOK_SECRETS = frozenset({"whsec_test", "whsec_local_dev"})
_DEV_KYC_WEBHOOK_SECRET = "kyc_whsec_local_dev"
KYC_PROVIDERS = frozenset({"none", "mock", "cashfree"})
PAYMENT_GATEWAYS = frozenset({"fake", "razorpay", "cashfree"})
CASHFREE_KYC_ENVS = frozenset({"sandbox", "production"})
MAP_PROVIDERS = frozenset({"none", "graphhopper"})

MIN_SECRET_CHARS = 32  # JWT_SECRET, PHONE_PEPPER: 256 bits, what HMAC-SHA256 expects
MIN_WEBHOOK_SECRET_CHARS = 16


def _is_aes256_key(key_b64: str) -> bool:
    try:
        return len(base64.b64decode(key_b64, validate=True)) == 32
    except ValueError:  # binascii.Error is a ValueError
        return False


@dataclass(frozen=True)
class Settings:
    """Runtime settings for API and worker processes."""

    app_env: str
    database_url: str
    jwt_secret: str
    phone_pepper: str
    pii_key_b64: str
    admin_jwt_audience: str
    payment_gateway: str
    razorpay_key_id: str
    razorpay_webhook_secret: str
    sms_provider: str
    push_provider: str
    min_app_version: str
    cors_origins: tuple[str, ...]
    razorpay_key_secret: str = ""  # Razorpay API secret (orders + reconciliation)
    # Media storage (B5): "local" stand-in or "gcs" (Google Cloud Storage)
    storage_backend: str = "local"
    gcs_bucket_prefix: str = ""  # e.g. "gigssy-staging" -> gigssy-staging-kyc-private
    gcs_signer_email: str = ""  # Cloud Run service account that signs URLs via IAM
    # SMS OTP (B5): MSG91 (DLT-registered template in India)
    msg91_auth_key: str = ""
    msg91_template_id: str = ""
    # One-time codes (owner, 12 Dec 2026): "email" until the SMS DLT registration is approved,
    # then "sms". Email codes go through MSG91 Email (EMAIL_PROVIDER=msg91) with the same
    # MSG91_AUTH_KEY; "console" prints them in the API terminal for local dev.
    otp_channel: str = "email"
    email_provider: str = "console"
    msg91_email_domain: str = ""  # verified sending domain in MSG91, e.g. mail.gigssy.com
    msg91_email_from: str = ""  # sender address on that domain, e.g. no-reply@mail.gigssy.com
    msg91_email_from_name: str = "Gigssy"
    msg91_email_notice_template_id: str = ""  # "your {{changed}} was changed" (A4); "" = none
    msg91_email_template_id: str = ""  # MSG91 email template with an {{otp}} variable
    # Push (B5): Firebase Cloud Messaging HTTP v1
    fcm_project_id: str = ""
    # MSG91 OTP widget (29 Dec 2026): the app sends and checks the phone code through MSG91's
    # SDK, the API confirms the result with MSG91_AUTH_KEY. The widget id and its token are in
    # the app build (EXPO_PUBLIC_MSG91_WIDGET_*), never here. Other codes follow OTP_CHANNEL.
    msg91_widget: bool = False
    # Real client IP behind proxies (audit O1): how many proxies in front of the API append
    # to X-Forwarded-For. 0 = use the socket peer (local dev); Cloud Run alone = 1;
    # Cloudflare in front of Cloud Run = 2. Never trust more hops than really exist.
    trusted_proxy_hops: int = 0
    # "x-real-ip" on Railway: read the caller's address from that header instead.
    client_ip_header: str = ""
    # Limits for ONE API process (S2). See "Connection budget" in DEVELOPER_GUIDE.md.
    api_threads: int = 10  # requests worked on at the same time; the rest wait in line
    db_pool_max: int = 12  # must be more than api_threads (resolve_db_pool_max)
    password_hash_parallel: int = 2  # each hash needs 64 MB
    database_direct_url: str = ""  # '' = database_url
    # Logs and error tracking (S3). "json" on servers, "text" locally (LOG_FORMAT).
    log_format: str = "text"
    sentry_dsn: str = ""  # '' = error tracking off
    release: str = ""  # the git commit, when the host gives it (Railway does)
    # Shared rate-limit counters (S7). '' = no general limits (local dev); production needs it.
    redis_url: str = ""
    # Hosted KYC (K1): DigiLocker + liveness + face match on the provider's page.
    # "mock" = a local test page (local/test only); "none" = only photo KYC works.
    kyc_provider: str = "none"
    kyc_webhook_secret: str = ""
    # Where the provider sends the person back. Cashfree accepts https only, so this is our own
    # page /v1/kyc/return, which opens kyc_app_link: the app's link (differs per app build).
    kyc_return_url: str = ""
    kyc_app_link: str = "gigssy://kyc/done"
    # K4: Cashfree Secure ID (DigiLocker). Webhooks are signed with the client secret.
    cashfree_kyc_client_id: str = ""
    cashfree_kyc_client_secret: str = ""
    cashfree_kyc_env: str = "sandbox"  # sandbox | production
    cashfree_kyc_api_version: str = "2024-12-01"
    # Payments: Cashfree Payment Gateway (24 Dec 2026). A different key pair from Secure ID (KYC).
    # Webhooks are signed with the client secret.
    cashfree_pg_client_id: str = ""
    cashfree_pg_client_secret: str = ""
    cashfree_pg_env: str = "sandbox"  # sandbox | production
    cashfree_pg_api_version: str = "2026-01-01"
    # Auto-pay for the worker plan: off = one-off payments only (owner, 24 Dec 2026).
    autopay_enabled: bool = False
    # Police verification: off until there is a policy for it (owner, 29 Dec 2026). Off = no gig
    # asks for it and no certificate is taken; the rule per category and old checks are kept.
    police_checks_enabled: bool = False
    # Staff enter a code from an authenticator app after signing in (A5). Can only be switched off
    # on a developer's computer; a staging or production API refuses to start without it.
    staff_second_step: bool = True
    # Public website (privacy policy, terms, account deletion page): sent to the app in /v1/meta
    public_web_url: str = "https://gigssy.com"
    # Help page (6.2): what the app may show. Empty = the app shows no contact and promises
    # no reply time; cases inside the app work either way.
    support_email: str = ""
    support_phone: str = ""
    support_reply_hours: int = 0  # 0 = no promise
    # Maps: address search. "none" = the API answers MAPS_UNAVAILABLE and the app falls back.
    map_geocoding_provider: str = "none"  # none | graphhopper
    # Maps: the way to a gig. "none" = MAPS_UNAVAILABLE; the app still offers Navigate.
    map_routing_provider: str = "none"  # none | graphhopper
    graphhopper_api_key: str = ""
    # What our GraphHopper plan allows, for all API copies together (counted in Redis).
    graphhopper_max_rps: int = 1
    graphhopper_daily_credits: int = 500
    # Seconds to keep found addresses in Redis; 0 = never (GraphHopper must agree first).
    map_provider_cache_ttl: int = 0
    # Gigs posted from this moment show ID-verified workers the exact address before an unlock
    # (maps M6a). None = only after an unlock.
    address_visible_from: datetime | None = None

    @property
    def is_dev(self) -> bool:
        return self.app_env in DEV_ENVS

    def assert_safe_for_environment(self) -> None:
        """Refuse to start staging/production with dev secrets or console adapters."""
        if self.is_dev:
            return
        # Messages name the variable and what it needs, never its value.
        problems = [
            f"{name} (at least {MIN_SECRET_CHARS} random characters)"
            for name, value, dev in (
                ("JWT_SECRET", self.jwt_secret, _DEV_JWT_SECRET),
                ("PHONE_PEPPER", self.phone_pepper, _DEV_PHONE_PEPPER),
            )
            if value == dev or len(value.strip()) < MIN_SECRET_CHARS
        ]
        if self.pii_key_b64 == _DEV_PII_KEY or not _is_aes256_key(self.pii_key_b64):
            problems.append("PII_KEY (base64 of 32 random bytes)")
        # Only the channel that really sends codes must be a real provider.
        if self.otp_channel == "sms" and self.sms_provider == "console":
            problems.append("SMS_PROVIDER=console")
        if self.otp_channel == "email" and self.email_provider == "console":
            problems.append("EMAIL_PROVIDER=console")
        if self.push_provider == "console":
            problems.append("PUSH_PROVIDER=console")
        if self.storage_backend == "local":
            problems.append("STORAGE_BACKEND=local")
        if not self.staff_second_step:
            problems.append("STAFF_SECOND_STEP=false")
        # A known webhook secret = anyone can forge "payment.captured" and unlock for free.
        if self.payment_gateway == "fake":
            problems.append("PAYMENT_GATEWAY=fake")
        # Only the gateway in use needs its keys.
        if self.payment_gateway == "razorpay":
            problems += self._razorpay_problems()
        if self.payment_gateway == "cashfree":
            problems += self._cashfree_pg_problems()
        # main.py sends allow_credentials=True: with "*" Starlette echoes ANY site's origin,
        # so any web page could call the API with a signed-in browser's cookies/headers.
        # Plain http (localhost dev servers) has no place outside local/test either.
        bad_origins = [o for o in self.cors_origins if o == "*" or not o.startswith("https://")]
        if bad_origins:
            problems.append(f"CORS_ORIGINS ({', '.join(bad_origins)}: https origins only)")
        # The mock page approves anyone who taps "pass": never outside local/test.
        if self.kyc_provider == "mock":
            problems.append("KYC_PROVIDER=mock (use none until the real provider is set up)")
        if self.kyc_provider == "cashfree":
            if not self.cashfree_kyc_client_id.strip():
                problems.append("CASHFREE_KYC_CLIENT_ID")
            if len(self.cashfree_kyc_client_secret.strip()) < MIN_WEBHOOK_SECRET_CHARS:
                problems.append(
                    f"CASHFREE_KYC_CLIENT_SECRET (at least {MIN_WEBHOOK_SECRET_CHARS} characters)"
                )
            if not is_kyc_return_page(self.kyc_return_url):
                problems.append("KYC_RETURN_URL (https://<api>/v1/kyc/return)")
            # Sandbox checks nobody's real ID: a sandbox "verified" in production is free.
            if self.app_env == "production" and self.cashfree_kyc_env != "production":
                problems.append("CASHFREE_KYC_ENV=production")
        if self.kyc_provider == "mock" and (
            self.kyc_webhook_secret == _DEV_KYC_WEBHOOK_SECRET
            or len(self.kyc_webhook_secret.strip()) < MIN_WEBHOOK_SECRET_CHARS
        ):
            problems.append(f"KYC_WEBHOOK_SECRET (at least {MIN_WEBHOOK_SECRET_CHARS} characters)")
        if (
            "graphhopper" in (self.map_geocoding_provider, self.map_routing_provider)
        ) and not self.graphhopper_api_key.strip():
            problems.append("GRAPHHOPPER_API_KEY")
        # Without Redis every API copy has no general limit: one bot can call the feed forever.
        if self.app_env == "production" and not self.redis_url:
            problems.append("REDIS_URL (rate limits)")
        if problems:
            raise InsecureConfiguration(
                f"APP_ENV={self.app_env} has missing, weak or dev settings: {', '.join(problems)}"
            )

    # Test cards are free money: a test key in production unlocks contacts for nothing.
    def _razorpay_problems(self) -> list[str]:
        problems = []
        if (
            self.razorpay_webhook_secret in _DEV_WEBHOOK_SECRETS
            or len(self.razorpay_webhook_secret.strip()) < MIN_WEBHOOK_SECRET_CHARS
        ):
            problems.append(
                f"RAZORPAY_WEBHOOK_SECRET (at least {MIN_WEBHOOK_SECRET_CHARS} characters)"
            )
        live_only = self.app_env == "production"
        key_prefixes = ("rzp_live_",) if live_only else ("rzp_live_", "rzp_test_")
        if self.razorpay_key_id == "rzp_test_local" or not self.razorpay_key_id.startswith(
            key_prefixes
        ):
            problems.append(f"RAZORPAY_KEY_ID ({' or '.join(key_prefixes)}...)")
        if not self.razorpay_key_secret.strip():
            problems.append("RAZORPAY_KEY_SECRET")
        return problems

    def _cashfree_pg_problems(self) -> list[str]:
        problems = []
        if not self.cashfree_pg_client_id.strip():
            problems.append("CASHFREE_PG_CLIENT_ID")
        if len(self.cashfree_pg_client_secret.strip()) < MIN_WEBHOOK_SECRET_CHARS:
            problems.append(
                f"CASHFREE_PG_CLIENT_SECRET (at least {MIN_WEBHOOK_SECRET_CHARS} characters)"
            )
        if self.app_env == "production" and self.cashfree_pg_env != "production":
            problems.append("CASHFREE_PG_ENV=production")
        return problems


def _kyc_provider(raw: str | None, app_env: str) -> str:
    """Default: the mock page in local/test, nothing elsewhere (photo KYC only)."""
    value = (raw or ("mock" if app_env in DEV_ENVS else "none")).strip().lower()
    if value not in KYC_PROVIDERS:
        raise ValueError(f"KYC_PROVIDER must be one of {sorted(KYC_PROVIDERS)}, not {raw!r}")
    return value


def _map_provider(name: str) -> str:
    raw = os.getenv(name, "")
    value = raw.strip().lower() or "none"
    if value not in MAP_PROVIDERS:
        raise ValueError(f"{name} must be one of {sorted(MAP_PROVIDERS)}, not {raw!r}")
    return value


def _seconds_or_off(name: str) -> int:
    raw = os.getenv(name, "").strip()
    return 0 if raw == "0" else positive_int({name: raw}, name, 0)


def _support_email(raw: str) -> str:
    value = raw.strip()
    if value and not re.fullmatch(r"[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+", value):
        raise ValueError("SUPPORT_EMAIL must be one email address")
    return value


def _support_phone(raw: str) -> str:
    value = re.sub(r"[\s-]", "", raw)
    if value and not re.fullmatch(r"\+?\d{8,15}", value):
        raise ValueError("SUPPORT_PHONE must be one phone number, like +918012345678")
    return value


def _address_visible_from(raw: str) -> datetime | None:
    """A typo or a missing time zone must stop the start-up, not show addresses too early."""
    if not raw.strip():
        return None
    try:
        value = datetime.fromisoformat(raw.strip())
    except ValueError:
        value = None
    if value is None or value.tzinfo is None:
        raise ValueError(
            "ADDRESS_VISIBLE_FROM must be a date and time with its zone, "
            f"like 2027-01-15T09:00:00+05:30, not {raw!r}"
        )
    return value


def _kyc_app_link(raw: str, app_env: str) -> str:
    """Default: the app build that goes with this environment (app/app.config.ts)."""
    value = raw.strip()
    if not value:
        scheme = {"production": "gigssy", "staging": "gigssy-staging"}.get(app_env, "gigssy-dev")
        return f"{scheme}://kyc/done"
    # Only our own app (exp:// = Expo Go): the return page must never lead anywhere else.
    if not re.fullmatch(r"(gigssy(-dev|-staging)?|exp)://[^\s\"'<>]+", value):
        raise ValueError("KYC_APP_LINK must be an app link, like gigssy://kyc/done")
    return value


def _cashfree_env(name: str) -> str:
    raw = os.getenv(name, "sandbox")
    value = raw.strip().lower()
    if value not in CASHFREE_KYC_ENVS:
        raise ValueError(f"{name} must be 'sandbox' or 'production', not {raw!r}")
    return value


def _payment_gateway(raw: str) -> str:
    value = raw.strip().lower()
    if value not in PAYMENT_GATEWAYS:
        raise ValueError(f"PAYMENT_GATEWAY must be one of {sorted(PAYMENT_GATEWAYS)}, not {raw!r}")
    return value


def _on_off(name: str, default: bool = False) -> bool:
    raw = os.getenv(name, "").strip().lower()
    if raw not in ("", "true", "false"):
        raise ValueError(f"{name} must be true or false, not {raw!r}")
    return raw == "true" if raw else default


def _otp_channel(raw: str) -> str:
    value = raw.strip().lower()
    if value not in ("sms", "email"):
        raise ValueError(f"OTP_CHANNEL must be 'sms' or 'email', not {raw!r}")
    return value


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    _load_dotenv_if_present()
    # Railway & co.: the Google key arrives as a variable; GCS/FCM read it from a file.
    from gigssy.shared.google_credentials import install_google_credentials

    install_google_credentials()
    raw_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://localhost:8081",
    )
    api_threads = positive_int(os.environ, "API_THREADS", 10)
    app_env = resolve_app_env(os.environ)
    return Settings(
        app_env=app_env,
        database_url=resolve_database_url(os.environ),
        jwt_secret=os.getenv("JWT_SECRET", _DEV_JWT_SECRET),
        phone_pepper=os.getenv("PHONE_PEPPER", _DEV_PHONE_PEPPER),
        pii_key_b64=os.getenv("PII_KEY", _DEV_PII_KEY),
        admin_jwt_audience=os.getenv("ADMIN_JWT_AUDIENCE", "gigssy-admin"),
        payment_gateway=_payment_gateway(os.getenv("PAYMENT_GATEWAY", "fake")),
        razorpay_key_id=os.getenv("RAZORPAY_KEY_ID", "rzp_test_local"),
        razorpay_webhook_secret=os.getenv("RAZORPAY_WEBHOOK_SECRET", "whsec_test"),
        sms_provider=os.getenv("SMS_PROVIDER", "console"),
        push_provider=os.getenv("PUSH_PROVIDER", "console"),
        min_app_version=os.getenv("MIN_APP_VERSION", "1.0.0"),
        cors_origins=tuple(o.strip() for o in raw_origins.split(",") if o.strip()),
        razorpay_key_secret=os.getenv("RAZORPAY_KEY_SECRET", ""),
        storage_backend=os.getenv("STORAGE_BACKEND", "local"),
        gcs_bucket_prefix=os.getenv("GCS_BUCKET_PREFIX", ""),
        gcs_signer_email=os.getenv("GCS_SIGNER_EMAIL", ""),
        msg91_auth_key=os.getenv("MSG91_AUTH_KEY", ""),
        msg91_template_id=os.getenv("MSG91_TEMPLATE_ID", ""),
        otp_channel=_otp_channel(os.getenv("OTP_CHANNEL", "email")),
        email_provider=os.getenv("EMAIL_PROVIDER", "console"),
        msg91_email_domain=os.getenv("MSG91_EMAIL_DOMAIN", ""),
        msg91_email_from=os.getenv("MSG91_EMAIL_FROM", ""),
        msg91_email_from_name=os.getenv("MSG91_EMAIL_FROM_NAME", "Gigssy"),
        msg91_email_notice_template_id=os.getenv("MSG91_EMAIL_NOTICE_TEMPLATE_ID", ""),
        msg91_email_template_id=os.getenv("MSG91_EMAIL_TEMPLATE_ID", ""),
        fcm_project_id=os.getenv("FCM_PROJECT_ID", ""),
        msg91_widget=_on_off("MSG91_WIDGET"),
        trusted_proxy_hops=int(os.getenv("TRUSTED_PROXY_HOPS", "0")),
        client_ip_header=resolve_client_ip_header(os.environ),
        api_threads=api_threads,
        db_pool_max=resolve_db_pool_max(os.environ, api_threads),
        password_hash_parallel=positive_int(os.environ, "PASSWORD_HASH_PARALLEL", 2),
        database_direct_url=resolve_direct_database_url(os.environ),
        log_format=resolve_log_format(os.environ),
        sentry_dsn=os.getenv("SENTRY_DSN", "").strip(),
        redis_url=os.getenv("REDIS_URL", "").strip(),
        release=os.getenv("RAILWAY_GIT_COMMIT_SHA", os.getenv("GIT_COMMIT", ""))[:12],
        kyc_provider=_kyc_provider(os.getenv("KYC_PROVIDER"), app_env),
        cashfree_pg_client_id=os.getenv("CASHFREE_PG_CLIENT_ID", "").strip(),
        cashfree_pg_client_secret=os.getenv("CASHFREE_PG_CLIENT_SECRET", "").strip(),
        cashfree_pg_env=_cashfree_env("CASHFREE_PG_ENV"),
        cashfree_pg_api_version=os.getenv("CASHFREE_PG_API_VERSION", "2026-01-01").strip(),
        autopay_enabled=_on_off("AUTOPAY_ENABLED"),
        police_checks_enabled=_on_off("POLICE_CHECKS_ENABLED"),
        staff_second_step=_on_off("STAFF_SECOND_STEP", default=True),
        kyc_webhook_secret=os.getenv(
            "KYC_WEBHOOK_SECRET", _DEV_KYC_WEBHOOK_SECRET if app_env in DEV_ENVS else ""
        ),
        kyc_return_url=os.getenv("KYC_RETURN_URL", "").strip(),
        kyc_app_link=_kyc_app_link(os.getenv("KYC_APP_LINK", ""), app_env),
        cashfree_kyc_client_id=os.getenv("CASHFREE_KYC_CLIENT_ID", "").strip(),
        cashfree_kyc_client_secret=os.getenv("CASHFREE_KYC_CLIENT_SECRET", "").strip(),
        cashfree_kyc_env=_cashfree_env("CASHFREE_KYC_ENV"),
        cashfree_kyc_api_version=os.getenv("CASHFREE_KYC_API_VERSION", "2024-12-01").strip(),
        public_web_url=os.getenv("PUBLIC_WEB_URL", "https://gigssy.com").rstrip("/"),
        support_email=_support_email(os.getenv("SUPPORT_EMAIL", "")),
        support_phone=_support_phone(os.getenv("SUPPORT_PHONE", "")),
        support_reply_hours=positive_int(os.environ, "SUPPORT_REPLY_HOURS", 0),
        map_geocoding_provider=_map_provider("MAP_GEOCODING_PROVIDER"),
        map_routing_provider=_map_provider("MAP_ROUTING_PROVIDER"),
        graphhopper_api_key=os.getenv("GRAPHHOPPER_API_KEY", "").strip(),
        graphhopper_max_rps=positive_int(os.environ, "GRAPHHOPPER_MAX_RPS", 1),
        graphhopper_daily_credits=positive_int(os.environ, "GRAPHHOPPER_DAILY_CREDITS", 500),
        map_provider_cache_ttl=_seconds_or_off("MAP_PROVIDER_CACHE_TTL"),
        address_visible_from=_address_visible_from(os.getenv("ADDRESS_VISIBLE_FROM", "")),
    )
