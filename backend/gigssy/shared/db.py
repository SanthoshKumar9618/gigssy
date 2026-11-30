"""Postgres async engine and session configuration (doc 4 timeouts & pool)."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker


def create_async_db_engine(database_url: str) -> AsyncEngine:
    """Create SQLAlchemy async engine tuned for short (<100 ms) OLTP transactions."""
    from sqlalchemy.ext.asyncio import create_async_engine

    return create_async_engine(
        database_url,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=10,
        connect_args={
            "timeout": 5,  # seconds to establish a connection; fail fast for /readyz
            "server_settings": {
                "statement_timeout": "3000",
                "lock_timeout": "3000",
                "idle_in_transaction_session_timeout": "10000",
            },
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
