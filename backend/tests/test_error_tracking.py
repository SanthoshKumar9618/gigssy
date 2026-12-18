"""S3: error tracking. Off until SENTRY_DSN is set; never sends personal data."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any

import pytest
import sentry_sdk
from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import Transport

from gigssy.shared.observability import init_error_tracking, scrub_event

PHONE = "+919876543210"


class Captured(Transport):
    events: list[dict[str, Any]] = []

    def capture_envelope(self, envelope: Envelope) -> None:
        for item in envelope.items:
            if item.type == "event" and item.payload.json is not None:
                Captured.events.append(item.payload.json)


@pytest.fixture
def tracking() -> Iterator[list[dict[str, Any]]]:
    Captured.events = []
    assert init_error_tracking("https://public@o0.ingest.example.invalid/1", "staging", Captured)
    yield Captured.events
    sentry_sdk.get_client().close()
    sentry_sdk.init()  # back to "off" for the other tests


def test_without_a_key_nothing_is_set_up() -> None:
    assert init_error_tracking("", "production") is False
    assert not sentry_sdk.get_client().is_active()


def test_an_error_log_becomes_one_event_without_personal_data(
    tracking: list[dict[str, Any]],
) -> None:
    password = "Monsoon@Kite42"  # a local variable: must never be sent
    try:
        raise ValueError(f"could not text {PHONE}")
    except ValueError:
        logging.getLogger("gigssy.workers").exception("periodic_job_failed")
    sentry_sdk.flush()
    (event,) = tracking
    text = repr(event)
    assert "ValueError" in text and event["environment"] == "staging"
    assert PHONE not in text and password not in text


def test_scrubbing_reaches_every_part_of_an_event() -> None:
    event = {
        "message": f"call {PHONE}",
        "extra": {"password": "x", "note": "mail asha@example.com"},
        "breadcrumbs": {"values": [{"message": f"sms {PHONE}"}]},
        "user": {"email": "asha@example.com"},
    }
    clean = scrub_event(event, {})
    assert clean is not None
    assert PHONE not in repr(clean) and "asha@example.com" not in repr(clean)
    assert "user" not in clean
