"""Logs and error tracking (S3, 18 Dec 2026).

* One line per log call. ``json`` on servers: one JSON object per line, which Railway's log
  search can filter (``@level:error``, ``@request_id:...``). ``text`` locally: readable.
* Every request gets an id (``X-Request-ID``), added to each line written while it runs and
  returned to the caller, so "it failed" plus an id finds the exact lines.
* Personal data never reaches a log line or an error report: phone numbers, emails and tokens
  are removed from text, and fields with sensitive names are blanked whatever they hold.
* Error tracking (Sentry) only when ``SENTRY_DSN`` is set; ERROR lines become reports.
"""

from __future__ import annotations

import json
import logging
import re
import sys
import time
import uuid
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any, TextIO

if TYPE_CHECKING:
    from starlette.types import ASGIApp, Message, Receive, Scope, Send

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)

REDACTED = "[REDACTED]"
# Blanked by name. Also any name containing "password", "secret" or "token".
_SENSITIVE_KEYS = frozenset(
    {
        "phone", "phone_e164", "phone_number", "otp", "code", "authorization", "cookie",
        "address", "email", "pepper", "pii_key", "dsn",
    }
)  # fmt: skip
_SENSITIVE_PARTS = ("password", "secret", "token")
# Removed from any text. Indian mobile numbers (with or without +91), emails, JWTs, bearer
# tokens. Digits next to other digits are not a phone: amounts, times and ids stay readable.
_PATTERNS = [
    (re.compile(r"\beyJ[\w-]+\.[\w-]+\.[\w-]+"), "[REDACTED_TOKEN]"),
    (re.compile(r"(?i)\bbearer\s+[\w.~+/=-]+"), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+"), "[REDACTED_EMAIL]"),
    (re.compile(r"(?<![\w-])(?:\+?91[-\s]?)?[6-9]\d{9}(?![\w-])"), "[REDACTED_PHONE]"),
]


def _sensitive(key: str) -> bool:
    k = key.lower()
    return k in _SENSITIVE_KEYS or any(part in k for part in _SENSITIVE_PARTS)


def scrub_text(text: str) -> str:
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


def scrub(value: Any) -> Any:
    """A copy of ``value`` with personal data removed (dicts, lists and text, at any depth)."""
    if isinstance(value, dict):
        return {k: REDACTED if _sensitive(str(k)) else scrub(v) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [scrub(v) for v in value]
    if isinstance(value, str):
        return scrub_text(value)
    return value


def scrub_payload(data: dict[str, Any]) -> dict[str, Any]:
    """Kept for older callers: the same as ``scrub`` for a dict."""
    cleaned: dict[str, Any] = scrub(data)
    return cleaned


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)


# ---------------------------------------------------------------- formatting
# Attributes every LogRecord has; anything else came from ``extra={...}``.
_RECORD_FIELDS = frozenset(vars(logging.makeLogRecord({}))) | {"message", "asctime"}


def _details(record: logging.LogRecord) -> dict[str, Any]:
    details = {k: v for k, v in vars(record).items() if k not in _RECORD_FIELDS}
    cleaned: dict[str, Any] = scrub(details)
    return cleaned


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        line: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": record.levelname.lower(),
            "logger": record.name,
            "message": scrub_text(record.getMessage()),
        }
        rid = request_id_var.get()
        if rid:
            line["request_id"] = rid
        line.update(_details(record))
        if record.exc_info:
            line["error"] = scrub_text(self.formatException(record.exc_info))
        return json.dumps(line, default=str, ensure_ascii=False)


class TextFormatter(logging.Formatter):
    """Local terminals: the message as is (``[gigssy] database: ...``), details after it."""

    def format(self, record: logging.LogRecord) -> str:
        parts = [] if record.levelno < logging.WARNING else [record.levelname]
        parts.append(scrub_text(record.getMessage()))
        parts += [f"{k}={v}" for k, v in _details(record).items()]
        text = " ".join(parts)
        if record.exc_info:
            text += "\n" + scrub_text(self.formatException(record.exc_info))
        return text


class _StdoutHandler(logging.StreamHandler[TextIO]):
    """Writes to whatever ``sys.stdout`` is now, not the one at start-up (tests swap it)."""

    @property
    def stream(self) -> TextIO:
        return sys.stdout

    @stream.setter
    def stream(self, _value: TextIO) -> None:
        pass


def configure_logging(fmt: str, level: str = "INFO", stream: TextIO | None = None) -> None:
    """Install our one handler on the root logger (replacing an earlier one of ours, leaving
    others, such as pytest's, alone) and send structlog's lines through it too."""
    import structlog

    root = logging.getLogger()
    for old in [h for h in root.handlers if getattr(h, "_gigssy", False)]:
        root.removeHandler(old)
    handler: logging.Handler = logging.StreamHandler(stream) if stream else _StdoutHandler()
    handler.setFormatter(JsonFormatter() if fmt == "json" else TextFormatter())
    setattr(handler, "_gigssy", True)  # noqa: B010  (marks ours, see the loop above)
    root.addHandler(handler)
    root.setLevel(level.upper())
    # uvicorn's access line: RequestLogMiddleware writes a better one. httpx and httpcore write
    # every outgoing URL at INFO, query string and all (vendor keys can sit there).
    for noisy in ("uvicorn.access", "httpx", "httpcore"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    structlog.configure(
        processors=[structlog.stdlib.render_to_log_kwargs],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=False,
    )


# ---------------------------------------------------------------- one line per request
_REQUEST_ID_RE = re.compile(r"[A-Za-z0-9._-]{8,64}")
_QUIET_PATHS = frozenset({"/healthz", "/readyz"})
_request_log = logging.getLogger("gigssy.request")


class RequestLogMiddleware:
    """Gives each request an id and writes one line when it ends: method, route (the
    pattern, never the real path or query, which can hold ids and tokens), status, time.

    A crash is written once, with its traceback, and the caller gets a 500 that carries the
    id, so support can find it. Plain ASGI, not ``BaseHTTPMiddleware``: no extra task, and
    streaming responses and WebSockets pass through untouched."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        incoming = dict(scope["headers"]).get(b"x-request-id", b"").decode("latin-1")
        rid = incoming if _REQUEST_ID_RE.fullmatch(incoming) else uuid.uuid4().hex
        request_id_var.set(rid)
        status = 0
        start = time.perf_counter()

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message["headers"] = [*message.get("headers", []), (b"x-request-id", rid.encode())]
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            self._write(scope, 500, start, logging.ERROR, exc_info=True)
            if status:  # the answer had already started: nothing more can be sent
                raise
            await self._crash_response(rid, send)
            return
        if scope["path"] in _QUIET_PATHS and status < 400:
            return
        self._write(scope, status, start, logging.ERROR if status >= 500 else logging.INFO)

    @staticmethod
    def _write(scope: Scope, status: int, start: float, level: int, exc_info: bool = False) -> None:
        route = getattr(scope.get("route"), "path", None) or "(no route)"
        _request_log.log(
            level,
            "request",
            exc_info=exc_info,
            extra={
                "method": scope["method"],
                "route": route,
                "status": status,
                "duration_ms": round((time.perf_counter() - start) * 1000, 1),
            },
        )

    @staticmethod
    async def _crash_response(rid: str, send: Send) -> None:
        body = json.dumps(
            {
                "type": "https://api.gigssy.com/errors/server_error",
                "title": "Server Error",
                "status": 500,
                "code": "SERVER_ERROR",
                "detail": "Something went wrong on our side",
                "request_id": rid,
            }
        ).encode()
        await send(
            {
                "type": "http.response.start",
                "status": 500,
                "headers": [
                    (b"content-type", b"application/problem+json"),
                    (b"content-length", str(len(body)).encode()),
                    (b"x-request-id", rid.encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


# ---------------------------------------------------------------- error tracking
def scrub_event(event: Any, _hint: Any) -> Any:
    """Sentry ``before_send``: personal data out of every part of a report."""
    event = scrub(event)
    event.pop("user", None)
    rid = request_id_var.get()
    if rid:
        event.setdefault("tags", {})["request_id"] = rid
    return event


def init_error_tracking(
    dsn: str, environment: str, transport: Any = None, release: str | None = None
) -> bool:
    """Turn Sentry on when a DSN is given; otherwise do nothing and say so (False).

    Only what we choose is sent: ERROR log lines and their tracebacks, after ``scrub_event``.
    No local variables (they can hold a password), no request bodies, headers or users, and
    no automatic integrations that patch libraries behind our back."""
    if not dsn.strip():
        return False
    import sentry_sdk
    from sentry_sdk.integrations.logging import LoggingIntegration

    sentry_sdk.init(
        dsn=dsn.strip(),
        environment=environment,
        release=release,
        transport=transport,
        before_send=scrub_event,
        before_breadcrumb=lambda crumb, _hint: scrub(crumb),
        default_integrations=False,
        auto_enabling_integrations=False,
        integrations=[
            LoggingIntegration(level=None, event_level=logging.ERROR, breadcrumb_level=logging.INFO)
        ],
        data_collection={
            "user_info": False,
            "http_bodies": [],
            "stack_frame_variables": False,
            "database_query_data": False,
            "frame_context_lines": 0,  # source lines around an error can hold literal secrets
        },
        traces_sample_rate=0,
    )
    return True
