"""Postgres engines and session factories (doc 4 timeouts & pool).

Two drivers, one DATABASE_URL:
- async (asyncpg): /readyz probe and Alembic.
- sync (psycopg 3): module repositories. Every module port is synchronous
  (``with uow: ...``, doc 5), and FastAPI runs sync endpoints in a thread pool.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from sqlalchemy import Engine
    from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker
    from sqlalchemy.orm import Session, sessionmaker

# Doc 4: keep transactions under 100 ms; never wait long on a lock or an idle transaction.
_SESSION_LIMITS_MS = {
    "statement_timeout": 3000,
    "lock_timeout": 3000,
    "idle_in_transaction_session_timeout": 10000,
}


# Postgres compiles ("JIT") a query it expects to be expensive. Ours are short, but it guesses
# too high for our reports: measured 31 Dec 2026, up to 1.2 s of compiling for 0.2 s of work.
_NO_JIT = "SET jit = off"


def like_contains(term: str) -> str:
    """A "contains" pattern for ``ILIKE :p ESCAPE '\\'`` that matches ``term`` literally.

    ``%`` and ``_`` are LIKE wildcards: without escaping, a search for ``_`` or ``%`` matches
    every row and ``a_b`` also finds ``axb``. The backslash is escaped first, so a term that
    already contains one stays literal too. Pair it with an explicit ``ESCAPE '\\'`` in SQL.
    """
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def to_sync_url(database_url: str) -> str:
    """Convert the app's asyncpg URL to the psycopg 3 dialect.

    ``postgresql+asyncpg://...?ssl=require`` -> ``postgresql+psycopg://...?sslmode=require``
    """
    url = database_url.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url.replace("ssl=require", "sslmode=require")


# Single-threaded programs (worker, command-line tools): one connection, plus one for code
# that opens a second transaction inside the first, plus one spare.
SINGLE_THREAD_POOL = 3


def worker_pool(relay_threads: int) -> int:
    """The worker: its main loop plus ``relay_threads`` handler threads, each of which may
    hold two connections at once; one spare so they can never all wait on each other."""
    return relay_threads + SINGLE_THREAD_POOL


def create_sync_db_engine(database_url: str, pool_max: int = SINGLE_THREAD_POOL) -> Engine:
    """Create the synchronous engine used by repositories and units of work. It never opens
    more than ``pool_max`` connections, and opens each one only when it is needed."""
    from sqlalchemy import create_engine, event

    engine = create_engine(
        to_sync_url(database_url),
        pool_pre_ping=True,
        pool_size=pool_max,
        max_overflow=0,
        pool_timeout=10,
        connect_args={"connect_timeout": 5},
    )

    @event.listens_for(engine, "connect")
    def _apply_session_limits(dbapi_conn: Any, _record: Any) -> None:
        # Set per connection with SET (not the `options` startup parameter), because
        # connection poolers such as Supabase's may reject unknown startup parameters.
        autocommit = dbapi_conn.autocommit
        dbapi_conn.autocommit = True
        with dbapi_conn.cursor() as cur:
            for name, value in _SESSION_LIMITS_MS.items():
                cur.execute(f"SET {name} = {int(value)}")
            cur.execute(_NO_JIT)
        dbapi_conn.autocommit = autocommit

    return engine


def create_sync_session_factory(engine: Engine) -> sessionmaker[Session]:
    from sqlalchemy.orm import sessionmaker

    return sessionmaker(engine, expire_on_commit=False)


def create_async_db_engine(database_url: str) -> AsyncEngine:
    """Create the async engine. Only /readyz and the start-up schema check use it."""
    from sqlalchemy.ext.asyncio import create_async_engine

    return create_async_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=1,
        max_overflow=1,
        connect_args={
            "timeout": 5,  # seconds to establish a connection; fail fast for /readyz
            "server_settings": {k: str(v) for k, v in _SESSION_LIMITS_MS.items()},
        },
    )


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

    return async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


async def check_db_ready(session_factory: Any) -> bool:
    """Run SELECT 1 for /readyz probe."""
    from sqlalchemy import text

    async with session_factory() as session:
        await session.execute(text("SELECT 1"))
    return True


def database_label(database_url: str) -> str:
    """``localhost:5434 (LOCAL Docker)`` or ``<host> (Supabase)``: no user, no password."""
    from urllib.parse import urlsplit

    parts = urlsplit(database_url.replace("+asyncpg", "").replace("+psycopg", ""))
    host, port = parts.hostname or "?", parts.port
    where = (
        "LOCAL Docker"
        if host in {"localhost", "127.0.0.1", "::1", "db"}
        else ("Supabase" if "supabase" in host else "remote")
    )
    return f"{host}{f':{port}' if port else ''} ({where})"
