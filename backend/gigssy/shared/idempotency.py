"""Idempotency keys for writes that are not money (S9, finding D12): ``ops.idempotency_keys``.

A phone on a weak network sends a request, the answer is lost, the phone tries again with
the SAME ``Idempotency-Key``. The second request must not do the work twice (two gigs, two
alerts to every nearby worker); it gets the first request's result.

How, in the caller's transaction:

1. ``claim`` INSERTs ``(user, key, request hash, result)`` with ON CONFLICT DO NOTHING.
2. Inserted: this is the first request; the caller goes on and commits its change WITH the key
   row, so the key exists exactly when the change does.
3. Not inserted: the key was used. Postgres made this INSERT wait until the first request's
   transaction ended (same primary key), so two copies racing get one winner. Same request
   hash: return the stored result. Different hash: ``KeyReused`` (a bug in the caller, 422).

Money writes keep their own keys on the order row (``payments.orders``); this is for the rest.
Rows older than 24 h are deleted by the daily retention job (S5).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import asdict, is_dataclass
from typing import TYPE_CHECKING, Any, Protocol

from gigssy.shared.kernel import DomainError

if TYPE_CHECKING:
    from sqlalchemy.orm import Session


class KeyReused(DomainError):
    """The same Idempotency-Key came with a different request body."""

    code = "IDEMPOTENCY_KEY_REUSED"
    http_status = 422


def request_hash(value: Any) -> bytes:
    """Same request -> same 32 bytes (dataclasses and dicts, keys sorted)."""
    data = asdict(value) if is_dataclass(value) and not isinstance(value, type) else value
    canonical = json.dumps(data, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode()).digest()


class RequestKeys(Protocol):
    def claim(
        self, user_id: uuid.UUID, key: str, digest: bytes, result: dict[str, Any]
    ) -> dict[str, Any] | None:
        """None = first use, ``result`` is stored. Otherwise the first request's result."""
        ...


_CLAIM = """
INSERT INTO ops.idempotency_keys (user_id, key, request_hash, response_code, response_body)
VALUES (:user_id, :key, :digest, 201, CAST(:body AS jsonb))
ON CONFLICT (user_id, key) DO NOTHING
RETURNING key
"""
_FIRST = """
SELECT request_hash, response_body FROM ops.idempotency_keys WHERE user_id = :user_id AND key = :key
"""


class SqlRequestKeys:
    """``RequestKeys`` on the unit of work's session (commits with the change)."""

    def __init__(self, session: Session) -> None:
        self._s = session

    def claim(
        self, user_id: uuid.UUID, key: str, digest: bytes, result: dict[str, Any]
    ) -> dict[str, Any] | None:
        from sqlalchemy import text

        params = {"user_id": user_id, "key": key}
        body = json.dumps(result, default=str)
        if self._s.execute(text(_CLAIM), {**params, "digest": digest, "body": body}).first():
            return None
        row = self._s.execute(text(_FIRST), params).one()
        if bytes(row.request_hash) != digest:
            raise KeyReused("this Idempotency-Key was already used for a different request")
        return dict(row.response_body or {})


class InMemoryRequestKeys:
    """For unit tests and in-memory wiring."""

    def __init__(self) -> None:
        self.rows: dict[tuple[uuid.UUID, str], tuple[bytes, dict[str, Any]]] = {}

    def claim(
        self, user_id: uuid.UUID, key: str, digest: bytes, result: dict[str, Any]
    ) -> dict[str, Any] | None:
        first = self.rows.get((user_id, key))
        if first is None:
            self.rows[(user_id, key)] = (digest, dict(result))
            return None
        if first[0] != digest:
            raise KeyReused("this Idempotency-Key was already used for a different request")
        return dict(first[1])
