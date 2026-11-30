"""12-factor application configuration loaded from environment variables."""

from __future__ import annotations

import os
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


@dataclass(frozen=True)
class Settings:
    """Runtime settings for API and worker processes."""

    app_env: str
    database_url: str
    jwt_secret: str
    admin_jwt_audience: str
    payment_gateway: str
    razorpay_key_id: str
    razorpay_webhook_secret: str
    sms_provider: str
    push_provider: str
    min_app_version: str
    cors_origins: tuple[str, ...]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    _load_dotenv_if_present()
    raw_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://localhost:8081",
    )
    return Settings(
        app_env=os.getenv("APP_ENV", "local"),
        database_url=os.getenv(
            "DATABASE_URL",
            "postgresql+asyncpg://gigssy:gigssy@localhost:5432/gigssy",
        ),
        jwt_secret=os.getenv("JWT_SECRET", "dev-only-jwt-secret-change-me"),
        admin_jwt_audience=os.getenv("ADMIN_JWT_AUDIENCE", "gigssy-admin"),
        payment_gateway=os.getenv("PAYMENT_GATEWAY", "fake"),
        razorpay_key_id=os.getenv("RAZORPAY_KEY_ID", "rzp_test_local"),
        razorpay_webhook_secret=os.getenv("RAZORPAY_WEBHOOK_SECRET", "whsec_test"),
        sms_provider=os.getenv("SMS_PROVIDER", "console"),
        push_provider=os.getenv("PUSH_PROVIDER", "console"),
        min_app_version=os.getenv("MIN_APP_VERSION", "1.0.0"),
        cors_origins=tuple(o.strip() for o in raw_origins.split(",") if o.strip()),
    )
