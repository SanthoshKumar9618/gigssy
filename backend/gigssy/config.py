"""12-factor application configuration loaded from environment variables."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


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

DB_TARGETS = frozenset({"local", "supabase"})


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
        url = env.get("DATABASE_URL", "postgresql+asyncpg://gigssy:gigssy@localhost:5432/gigssy")
    check_supabase_pooler_url(url)
    return url


# Development-only secrets. They make `docker compose up` work offline, and are refused
# outside DEV_ENVS so a misconfigured staging/prod never runs on publicly known keys.
_DEV_JWT_SECRET = "dev-only-jwt-secret-change-me-32+bytes"
_DEV_PHONE_PEPPER = "dev-only-phone-pepper-change-me"
_DEV_PII_KEY = "ZGV2LW9ubHktcGlpLWtleS0zMi1ieXRlcy0hISEhISE="  # base64 of 32 dev bytes


class InsecureConfiguration(RuntimeError):
    """A development default or console adapter was configured outside local/test."""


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
    msg91_email_template_id: str = ""  # MSG91 email template with an {{otp}} variable
    # Push (B5): Firebase Cloud Messaging HTTP v1
    fcm_project_id: str = ""
    # Real client IP behind proxies (audit O1): how many proxies in front of the API append
    # to X-Forwarded-For. 0 = use the socket peer (local dev); Cloud Run alone = 1;
    # Cloudflare in front of Cloud Run = 2. Never trust more hops than really exist.
    trusted_proxy_hops: int = 0
    # Public website (privacy policy, terms, account deletion page): sent to the app in /v1/meta
    public_web_url: str = "https://gigssy.com"

    @property
    def is_dev(self) -> bool:
        return self.app_env in DEV_ENVS

    def assert_safe_for_environment(self) -> None:
        """Refuse to start staging/production with dev secrets or console adapters."""
        if self.is_dev:
            return
        problems = [
            name
            for name, value, dev in (
                ("JWT_SECRET", self.jwt_secret, _DEV_JWT_SECRET),
                ("PHONE_PEPPER", self.phone_pepper, _DEV_PHONE_PEPPER),
                ("PII_KEY", self.pii_key_b64, _DEV_PII_KEY),
            )
            if value == dev
        ]
        # Only the channel that really sends codes must be a real provider.
        if self.otp_channel == "sms" and self.sms_provider == "console":
            problems.append("SMS_PROVIDER=console")
        if self.otp_channel == "email" and self.email_provider == "console":
            problems.append("EMAIL_PROVIDER=console")
        if self.push_provider == "console":
            problems.append("PUSH_PROVIDER=console")
        if self.storage_backend == "local":
            problems.append("STORAGE_BACKEND=local")
        # A known webhook secret = anyone can forge "payment.captured" and unlock for free.
        if self.payment_gateway == "fake":
            problems.append("PAYMENT_GATEWAY=fake")
        if self.razorpay_webhook_secret == "whsec_test":
            problems.append("RAZORPAY_WEBHOOK_SECRET")
        # main.py sends allow_credentials=True: with "*" Starlette echoes ANY site's origin,
        # so any web page could call the API with a signed-in browser's cookies/headers.
        # Plain http (localhost dev servers) has no place outside local/test either.
        bad_origins = [o for o in self.cors_origins if o == "*" or not o.startswith("https://")]
        if bad_origins:
            problems.append(f"CORS_ORIGINS ({', '.join(bad_origins)}: https origins only)")
        if problems:
            raise InsecureConfiguration(
                f"APP_ENV={self.app_env} must not use dev values: {', '.join(problems)}"
            )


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
    return Settings(
        app_env=os.getenv("APP_ENV", "local"),
        database_url=resolve_database_url(os.environ),
        jwt_secret=os.getenv("JWT_SECRET", _DEV_JWT_SECRET),
        phone_pepper=os.getenv("PHONE_PEPPER", _DEV_PHONE_PEPPER),
        pii_key_b64=os.getenv("PII_KEY", _DEV_PII_KEY),
        admin_jwt_audience=os.getenv("ADMIN_JWT_AUDIENCE", "gigssy-admin"),
        payment_gateway=os.getenv("PAYMENT_GATEWAY", "fake"),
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
        msg91_email_template_id=os.getenv("MSG91_EMAIL_TEMPLATE_ID", ""),
        fcm_project_id=os.getenv("FCM_PROJECT_ID", ""),
        trusted_proxy_hops=int(os.getenv("TRUSTED_PROXY_HOPS", "0")),
        public_web_url=os.getenv("PUBLIC_WEB_URL", "https://gigssy.com").rstrip("/"),
    )
