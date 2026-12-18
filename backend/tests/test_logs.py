"""S3: logs a person can search, with no personal data in them. No database needed."""

from __future__ import annotations

import io
import json
import logging
from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import pytest
import structlog
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gigssy.shared.observability import (
    JsonFormatter,
    RequestLogMiddleware,
    configure_logging,
    request_id_var,
    scrub,
    scrub_text,
)

PHONE = "+919876543210"
JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJlLXZhbHVl"


@pytest.fixture
def lines() -> Iterator[io.StringIO]:
    """Our JSON handler on the root logger, writing into a buffer."""
    out = io.StringIO()
    configure_logging("json", stream=out)
    yield out
    configure_logging("text")


def _records(out: io.StringIO) -> list[dict[str, Any]]:
    return [json.loads(line) for line in out.getvalue().splitlines() if line.strip()]


# ---------------------------------------------------------------- removing personal data
@pytest.mark.parametrize(
    "text",
    [
        f"sms to {PHONE} failed",
        "sms to 9876543210 failed",
        "reset for asha.t@example.com",
        f"Authorization: Bearer {JWT}",
        f"token={JWT}",
    ],
)
def test_phone_numbers_emails_and_tokens_are_removed_from_text(text: str) -> None:
    clean = scrub_text(text)
    for secret in ("9876543210", "asha.t@example.com", JWT):
        assert secret not in clean


def test_ids_amounts_and_times_are_kept() -> None:
    text = "order 019b2c4e-7a10-7f00-8000-123456789012 paid 49900 paise at 1765958400123"
    assert scrub_text(text) == text


def test_named_fields_are_removed_whatever_they_hold() -> None:
    data = {
        "password": "Monsoon@Kite42",
        "new_password": "x",
        "refresh_token": "r",
        "otp": "482913",
        "nested": {"phone_e164": PHONE, "city": "Mysuru"},
        "items": [{"code": "1234"}, "call 9876543210"],
        "count": 3,
    }
    clean = scrub(data)
    assert clean["count"] == 3 and clean["nested"]["city"] == "Mysuru"
    assert "Monsoon@Kite42" not in json.dumps(clean) and "482913" not in json.dumps(clean)
    assert PHONE not in json.dumps(clean) and "9876543210" not in json.dumps(clean)


# ---------------------------------------------------------------- JSON lines
def test_a_log_line_is_one_json_object_with_its_details(lines: io.StringIO) -> None:
    logging.getLogger("gigssy.test").info("sms_unavailable", extra={"to": PHONE, "attempt": 2})
    (rec,) = _records(lines)
    assert rec["message"] == "sms_unavailable" and rec["level"] == "info"
    assert rec["attempt"] == 2 and PHONE not in json.dumps(rec)
    assert rec["logger"] == "gigssy.test" and rec["time"].endswith("Z")


def test_structlog_lines_get_the_same_format(lines: io.StringIO) -> None:
    structlog.get_logger("gigssy.main").warning("readyz.schema_behind", database_revision="0019")
    (rec,) = _records(lines)
    assert (rec["message"], rec["level"], rec["database_revision"]) == (
        "readyz.schema_behind",
        "warning",
        "0019",
    )


def test_an_error_keeps_its_traceback_without_personal_data(lines: io.StringIO) -> None:
    try:
        raise ValueError(f"bad phone {PHONE}")
    except ValueError:
        logging.getLogger("gigssy.test").exception("job_failed")
    (rec,) = _records(lines)
    assert "ValueError" in rec["error"] and PHONE not in rec["error"]


def test_info_lines_are_written_on_a_server(lines: io.StringIO) -> None:
    """Before S3 the default level dropped every INFO line."""
    logging.getLogger("gigssy.modules.payments").info("plan_purchased")
    assert _records(lines)[0]["message"] == "plan_purchased"


def test_outgoing_urls_are_not_logged(lines: io.StringIO) -> None:
    logging.getLogger("httpx").info("HTTP Request: GET https://api.example/v1?authkey=abc")
    assert _records(lines) == []


def test_configuring_twice_keeps_one_handler_and_leaves_pytests_alone() -> None:
    root = logging.getLogger()
    others = [h for h in root.handlers if not getattr(h, "_gigssy", False)]
    configure_logging("json")
    configure_logging("text")
    ours = [h for h in root.handlers if getattr(h, "_gigssy", False)]
    assert len(ours) == 1
    assert [h for h in root.handlers if not getattr(h, "_gigssy", False)] == others


def test_the_formatter_names_the_request() -> None:
    token = request_id_var.set("req-abc12345")
    try:
        record = logging.makeLogRecord({"msg": "x", "levelname": "INFO", "name": "n"})
        assert json.loads(JsonFormatter().format(record))["request_id"] == "req-abc12345"
    finally:
        request_id_var.reset(token)


# ---------------------------------------------------------------- one line per request
def _app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(RequestLogMiddleware)

    @app.get("/v1/jobs/{job_id}")
    def job(job_id: str) -> dict[str, str]:
        logging.getLogger("gigssy.jobs").info("job_read")
        return {"id": job_id}

    @app.get("/boom")
    def boom() -> None:
        raise RuntimeError(f"failed for {PHONE}")

    @app.get("/healthz")
    def healthz() -> str:
        return "ok"

    return app


def test_each_request_gets_an_id_and_one_line(lines: io.StringIO) -> None:
    with TestClient(_app()) as client:
        resp = client.get("/v1/jobs/123?token=secret-value")
    rid = resp.headers["x-request-id"]
    recs = _records(lines)
    inside, done = recs[-2], recs[-1]
    assert inside["message"] == "job_read" and inside["request_id"] == rid
    assert done["message"] == "request" and done["request_id"] == rid
    assert (done["method"], done["route"], done["status"]) == ("GET", "/v1/jobs/{job_id}", 200)
    assert done["duration_ms"] >= 0
    assert "secret-value" not in lines.getvalue() and "/v1/jobs/123" not in lines.getvalue()


def test_a_good_incoming_request_id_is_kept_and_a_bad_one_replaced() -> None:
    with TestClient(_app()) as client:
        good = client.get("/v1/jobs/1", headers={"x-request-id": "railway-7f3a9c21"})
        bad = client.get("/v1/jobs/1", headers={"x-request-id": 'x" injected'})
    assert good.headers["x-request-id"] == "railway-7f3a9c21"
    assert bad.headers["x-request-id"] != 'x" injected'
    assert len(bad.headers["x-request-id"]) == 32


def test_a_crash_is_one_error_line_and_the_user_gets_the_id(lines: io.StringIO) -> None:
    with TestClient(_app(), raise_server_exceptions=False) as client:
        resp = client.get("/boom")
    assert resp.status_code == 500
    body = resp.json()
    assert body["code"] == "SERVER_ERROR" and body["request_id"] == resp.headers["x-request-id"]
    assert PHONE not in resp.text
    (err,) = [r for r in _records(lines) if r["level"] == "error"]
    assert err["request_id"] == body["request_id"] and err["status"] == 500
    assert "RuntimeError" in err["error"] and PHONE not in err["error"]


def test_health_checks_are_not_logged(lines: io.StringIO) -> None:
    with TestClient(_app()) as client:
        client.get("/healthz")
    assert _records(lines) == []


def test_the_real_app_uses_the_middleware() -> None:
    from gigssy.config import get_settings
    from gigssy.main import create_app

    app = create_app(replace(get_settings(), app_env="test"))
    assert any(m.cls is RequestLogMiddleware for m in app.user_middleware)
