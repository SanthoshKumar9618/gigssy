"""Notification channels (Strategy, doc 7): console for local dev, FCM HTTP v1 for real.

Both have the same ``send(user_id, title, body)``; the wiring picks one by PUSH_PROVIDER.
"""

from __future__ import annotations

import uuid
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from gigssy.shared.observability import get_logger
from gigssy.shared.resilience import TransientError

logger = get_logger(__name__)


class ConsolePushChannel:
    name: str = "push"

    def __init__(self, keep_last: int = 1000) -> None:
        # Bounded, so a long-running worker never grows memory; tests read it.
        self.sent: deque[tuple[uuid.UUID, str, str]] = deque(maxlen=keep_last)

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        self.sent.append((user_id, title, body))
        logger.info("push_console_sent", extra={"user_id": str(user_id), "title": title})


class ConsoleSmsChannel:
    name: str = "sms"

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        logger.info("sms_console_sent", extra={"user_id": str(user_id), "title": title})


FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
# FCM v1 error codes meaning "this token will never work again": delete it.
_DEAD_TOKEN_CODES = frozenset({"UNREGISTERED", "INVALID_ARGUMENT", "NOT_FOUND"})


def google_access_token() -> str:
    """OAuth token for FCM from the runtime service account (Cloud Run) or
    GOOGLE_APPLICATION_CREDENTIALS locally. google-auth caches and refreshes it."""
    import google.auth  # type: ignore[import-not-found]
    from google.auth.transport.requests import Request  # type: ignore[import-not-found]

    global _creds
    if _creds is None:
        _creds, _ = google.auth.default(scopes=[FCM_SCOPE])
    if not _creds.valid:
        _creds.refresh(Request())
    return str(_creds.token)


_creds: Any = None


@dataclass
class FcmPushChannel:
    """Firebase Cloud Messaging HTTP v1 (PUSH_PROVIDER=fcm). One message per device token
    (a user can have a phone and a tablet). Android and iOS both go through FCM (APNs keys
    are uploaded to Firebase), so there is one code path.

    Failure rules:
    * 429 / 5xx / network: ``TransientError`` -> the circuit breaker counts it, and the
      caller keeps the inbox item (the inbox is the source of truth, doc 1).
    * token unregistered/invalid: the token is deleted via ``forget_token`` (the app
      re-registers on next launch); not an error.
    * other 4xx: our payload or credentials are wrong; logged loudly, not retried.

    The body never carries chat text or addresses: lock screens are public.
    """

    project_id: str
    tokens_for: Callable[[uuid.UUID], list[str]]
    forget_token: Callable[[str], None]
    access_token: Callable[[], str] = google_access_token
    http: Any = None
    name: str = "push"

    def __post_init__(self) -> None:
        if not self.project_id:
            raise ValueError("PUSH_PROVIDER=fcm needs FCM_PROJECT_ID")
        if self.http is None:
            import httpx

            self.http = httpx.Client(timeout=httpx.Timeout(5.0, connect=3.0))

    @property
    def url(self) -> str:
        return f"https://fcm.googleapis.com/v1/projects/{self.project_id}/messages:send"

    def send(self, user_id: uuid.UUID, title: str, body: str) -> None:
        tokens = self.tokens_for(user_id)
        if not tokens:
            return  # no device registered (or push permission denied): inbox only
        delivered, transient = 0, 0
        for token in tokens:
            outcome = self._send_one(token, title, body)
            if outcome == "ok":
                delivered += 1
            elif outcome == "transient":
                transient += 1
        if delivered == 0 and transient:
            raise TransientError("fcm unavailable")

    def _send_one(self, token: str, title: str, body: str) -> str:
        import httpx

        message = {
            "message": {
                "token": token,
                "notification": {"title": title, "body": body},
                "android": {"priority": "high"},
                "apns": {"headers": {"apns-priority": "10"}},
            }
        }
        try:
            resp = self.http.post(
                self.url,
                json=message,
                headers={"Authorization": f"Bearer {self.access_token()}"},
            )
        except httpx.TransportError:
            return "transient"
        if resp.status_code == 200:
            return "ok"
        if resp.status_code == 429 or resp.status_code >= 500:
            return "transient"
        if self._error_code(resp) in _DEAD_TOKEN_CODES:
            self.forget_token(token)
            return "dead_token"
        logger.error("push_rejected", extra={"status": resp.status_code})
        return "rejected"

    @staticmethod
    def _error_code(resp: Any) -> str:
        try:
            err = resp.json().get("error", {})
        except ValueError:
            return ""
        for detail in err.get("details", []):
            if detail.get("errorCode"):
                return str(detail["errorCode"])
        return str(err.get("status", ""))
