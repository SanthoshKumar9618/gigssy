"""The chat LISTEN bridge must survive Postgres being unavailable (3 Dec 2026: the DB
container was stopped, uvicorn logged `chat_listen_failed` once and live chat stayed off until
a manual restart). Now it retries in the background and reconnects by itself."""

from __future__ import annotations

import asyncio
import json
import uuid
from typing import Any

import pytest

from gigssy.config import get_settings
from gigssy.modules.chat.infra.postgres import NOTIFY_CHANNEL
from gigssy.modules.chat.infra.realtime import PgNotifyBridge
from tests.test_unlocks import _db_ready


class RecordingHub:
    def __init__(self) -> None:
        self.frames: list[dict[str, Any]] = []

    async def deliver(self, frame: dict[str, Any]) -> int:
        self.frames.append(frame)
        return 1


async def _wait_for(cond: Any, timeout: float = 10.0) -> bool:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        if cond():
            return True
        await asyncio.sleep(0.05)
    return False


async def test_unreachable_db_does_not_break_startup_and_keeps_retrying(caplog: Any) -> None:
    # port 1 on localhost: nothing listens there, connect fails at once
    bridge = PgNotifyBridge(
        "postgresql+asyncpg://x:y@127.0.0.1:1/none", RecordingHub(), retry_min=0.01, retry_max=0.02
    )
    assert await bridge.start() is False
    assert not bridge.connected

    def retries() -> list[Any]:
        return [r for r in caplog.records if r.message == "chat_listen_unavailable"]

    # (a refused connect takes ~2 s on Windows, so wait for the retry instead of sleeping)
    assert await _wait_for(lambda: len(retries()) >= 2, 15), "keeps retrying in the background"
    assert all(r.exc_info is None for r in retries()), "one short line per retry, no traceback"
    await bridge.stop()  # cancels the retry loop cleanly


@pytest.mark.skipif(not _db_ready(), reason="no Postgres with the Gigssy schema")
async def test_reconnects_after_the_connection_is_killed_and_delivers_again() -> None:
    import asyncpg  # type: ignore[import-untyped]

    dsn = get_settings().database_url
    plain = dsn.replace("postgresql+asyncpg://", "postgresql://").split("?")[0]
    hub = RecordingHub()
    bridge = PgNotifyBridge(dsn, hub, retry_min=0.05, retry_max=0.2)
    assert await bridge.start() is True

    admin = await asyncpg.connect(plain)
    try:
        # Simulate a DB restart / network drop: Postgres kills the LISTEN connection.
        pid = bridge._conn.get_server_pid()
        await admin.execute("select pg_terminate_backend($1)", pid)
        assert await _wait_for(lambda: not bridge.connected, 5), "notices the drop"
        assert await _wait_for(lambda: bridge.connected, 10), "reconnects by itself"
        assert bridge._conn.get_server_pid() != pid

        marker = str(uuid.uuid4())
        await admin.execute(
            "select pg_notify($1, $2)", NOTIFY_CHANNEL, json.dumps({"recipients": [], "m": marker})
        )
        assert await _wait_for(lambda: any(f.get("m") == marker for f in hub.frames), 5)
    finally:
        await admin.close()
        await bridge.stop()
