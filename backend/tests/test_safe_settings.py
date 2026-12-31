"""S1 (17 Dec 2026): a public server must refuse to start on missing or weak settings.

No database needed. Every refusal names the variable and never shows its value.
"""

from __future__ import annotations

from dataclasses import replace
from types import SimpleNamespace

import pytest
from starlette.requests import Request

from gigssy.config import (
    DatabaseConfigError,
    InsecureConfiguration,
    Settings,
    get_settings,
    normalize_database_url,
    resolve_app_env,
    resolve_client_ip_header,
    resolve_database_url,
)
from gigssy.shared.auth import client_ip

RAILWAY = {"RAILWAY_ENVIRONMENT_NAME": "production", "RAILWAY_PROJECT_ID": "p"}


def _production() -> Settings:
    return replace(
        get_settings(),
        app_env="production",
        jwt_secret="j" * 40,
        phone_pepper="p" * 40,
        pii_key_b64="cHJvZC1rZXktMzItYnl0ZXMtISEhISEhISEhISEhISE=",
        otp_channel="email",
        email_provider="msg91",
        push_provider="fcm",
        staff_second_step=True,
        storage_backend="gcs",
        payment_gateway="razorpay",
        razorpay_key_id="rzp_live_abc123",
        razorpay_key_secret="k" * 24,
        razorpay_webhook_secret="w" * 32,
        cors_origins=("https://admin.gigssy.com",),
        kyc_provider="none",  # K1: the mock is local-only; "none" = photo KYC only
        redis_url="redis://redis.railway.internal:6379",  # S7: rate limits
    )


# ---------------------------------------------------------------- R1: APP_ENV
def test_on_a_laptop_a_missing_app_env_is_local() -> None:
    assert resolve_app_env({}) == "local"
    assert resolve_app_env({"APP_ENV": " Staging "}) == "staging"


@pytest.mark.parametrize("value", [None, "", "local", "test"])
def test_railway_refuses_a_missing_or_dev_app_env(value: str | None) -> None:
    env = dict(RAILWAY) if value is None else {**RAILWAY, "APP_ENV": value}
    with pytest.raises(InsecureConfiguration, match="APP_ENV"):
        resolve_app_env(env)


def test_railway_accepts_staging_and_production() -> None:
    assert resolve_app_env({**RAILWAY, "APP_ENV": "staging"}) == "staging"
    assert resolve_app_env({**RAILWAY, "APP_ENV": "production"}) == "production"


def test_a_misspelt_app_env_is_refused() -> None:
    with pytest.raises(InsecureConfiguration, match="APP_ENV"):
        resolve_app_env({"APP_ENV": "prodution"})


def test_get_settings_really_uses_the_railway_check(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("RAILWAY_PROJECT_ID", "p")
    monkeypatch.setenv("APP_ENV", "local")
    get_settings.cache_clear()
    try:
        with pytest.raises(InsecureConfiguration, match="APP_ENV"):
            get_settings()
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


# ---------------------------------------------------------------- R2: secrets
def test_good_production_settings_start() -> None:
    _production().assert_safe_for_environment()


def test_production_without_redis_has_no_rate_limits_so_it_is_refused() -> None:
    with pytest.raises(InsecureConfiguration, match="REDIS_URL"):
        replace(_production(), redis_url="").assert_safe_for_environment()
    staging = replace(_production(), app_env="staging", redis_url="")
    staging.assert_safe_for_environment()  # staging may run without it (limits off)


@pytest.mark.parametrize(
    ("field", "value", "name"),
    [
        ("jwt_secret", "", "JWT_SECRET"),
        ("jwt_secret", "tooshort-7391", "JWT_SECRET"),
        ("jwt_secret", " " * 40, "JWT_SECRET"),
        ("phone_pepper", "", "PHONE_PEPPER"),
        ("phone_pepper", "tooshort-7391", "PHONE_PEPPER"),
        ("pii_key_b64", "", "PII_KEY"),
        ("pii_key_b64", "bm90LTMyLWJ5dGVz", "PII_KEY"),
        ("pii_key_b64", "not base64 %%%", "PII_KEY"),
        ("razorpay_webhook_secret", "", "RAZORPAY_WEBHOOK_SECRET"),
        ("razorpay_webhook_secret", "whsec_test", "RAZORPAY_WEBHOOK_SECRET"),
        ("razorpay_webhook_secret", "whsec_local_dev", "RAZORPAY_WEBHOOK_SECRET"),
        ("razorpay_key_id", "", "RAZORPAY_KEY_ID"),
        ("razorpay_key_id", "rzp_test_local", "RAZORPAY_KEY_ID"),
        ("razorpay_key_secret", "", "RAZORPAY_KEY_SECRET"),
    ],
)
def test_production_refuses_a_missing_or_weak_secret(field: str, value: str, name: str) -> None:
    with pytest.raises(InsecureConfiguration, match=name) as err:
        replace(_production(), **{field: value}).assert_safe_for_environment()
    if value.strip():
        assert value not in str(err.value)


def test_razorpay_test_keys_are_for_staging_only() -> None:
    """Test cards are free: with a test key in production, anyone unlocks without paying."""
    cfg = replace(_production(), razorpay_key_id="rzp_test_abc123")
    with pytest.raises(InsecureConfiguration, match="RAZORPAY_KEY_ID"):
        cfg.assert_safe_for_environment()
    replace(cfg, app_env="staging").assert_safe_for_environment()


def test_local_keeps_working_without_real_secrets() -> None:
    replace(_production(), app_env="local", jwt_secret="x").assert_safe_for_environment()


# ---------------------------------------------------------------- R3: database URL
@pytest.mark.parametrize(
    ("given", "expected"),
    [
        ("postgresql://u:p%40w@h:5432/d", "postgresql+asyncpg://u:p%40w@h:5432/d"),
        ("postgres://u:p@h/d", "postgresql+asyncpg://u:p@h/d"),
        ("postgresql+asyncpg://u:p@h/d?ssl=require", "postgresql+asyncpg://u:p@h/d?ssl=require"),
        ("postgresql://u:p@h/d?sslmode=require", "postgresql+asyncpg://u:p@h/d?ssl=require"),
    ],
)
def test_hosts_plain_database_url_gets_our_driver(given: str, expected: str) -> None:
    assert normalize_database_url(given) == expected
    assert resolve_database_url({"DATABASE_URL": given}) == expected


def test_railways_url_gives_an_asyncpg_engine() -> None:
    from gigssy.shared.db import create_async_db_engine

    engine = create_async_db_engine(resolve_database_url({"DATABASE_URL": "postgresql://u:p@h/d"}))
    assert engine.dialect.driver == "asyncpg"


@pytest.mark.parametrize("extra", [RAILWAY, {"APP_ENV": "production"}, {"APP_ENV": "staging"}])
@pytest.mark.parametrize("url", [{}, {"DATABASE_URL": " "}])
def test_a_server_without_database_url_is_refused(
    extra: dict[str, str], url: dict[str, str]
) -> None:
    with pytest.raises(DatabaseConfigError, match="DATABASE_URL"):
        resolve_database_url({**extra, **url})


# ---------------------------------------------------------------- R4: client IP
def _request(headers: dict[str, str], ip_header: str, hops: int = 0) -> Request:
    state = SimpleNamespace(trusted_proxy_hops=hops, client_ip_header=ip_header)
    return Request(
        {
            "type": "http",
            "headers": [(k.encode(), v.encode()) for k, v in headers.items()],
            "client": ("100.64.0.2", 443),
            "app": SimpleNamespace(state=state),
        }
    )


def test_x_real_ip_is_used_when_told_to() -> None:
    req = _request({"x-real-ip": "49.37.10.20", "x-forwarded-for": "6.6.6.6"}, "x-real-ip")
    assert client_ip(req) == "49.37.10.20"


def test_x_real_ip_is_ignored_unless_told_to() -> None:
    """Without a proxy that sets it, anyone could write this header."""
    assert client_ip(_request({"x-real-ip": "6.6.6.6"}, "")) == "100.64.0.2"


def test_a_missing_or_broken_x_real_ip_is_none_never_the_shared_proxy_address() -> None:
    assert client_ip(_request({}, "x-real-ip")) is None
    assert client_ip(_request({"x-real-ip": "nonsense"}, "x-real-ip")) is None


def test_railway_reads_x_real_ip_by_default() -> None:
    assert resolve_client_ip_header({}) == ""
    assert resolve_client_ip_header(RAILWAY) == "x-real-ip"
    assert resolve_client_ip_header({"CLIENT_IP_HEADER": "X-Real-IP"}) == "x-real-ip"
    assert resolve_client_ip_header({**RAILWAY, "TRUSTED_PROXY_HOPS": "2"}) == ""
    with pytest.raises(ValueError, match="CLIENT_IP_HEADER"):
        resolve_client_ip_header({"CLIENT_IP_HEADER": "x-anything"})


def test_the_app_passes_the_header_setting_to_client_ip() -> None:
    from gigssy.main import create_app

    app = create_app(replace(get_settings(), app_env="test", client_ip_header="x-real-ip"))
    assert app.state.client_ip_header == "x-real-ip"
