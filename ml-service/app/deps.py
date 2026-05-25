"""
FastAPI dependency providers.

get_redis yields the shared Redis client. The underlying factory is memoised
via functools.lru_cache, which is thread-safe (it holds an internal lock),
so concurrent requests on a fresh process cannot create multiple pools.

Tests override get_redis via app.dependency_overrides[get_redis] = lambda: mock.
"""

from __future__ import annotations

import os
from functools import lru_cache
from typing import Generator

import redis


@lru_cache(maxsize=1)
def _build_redis() -> redis.Redis:
    """Create (and cache) the Redis connection pool. Called at most once per process."""
    url = os.environ.get("REDIS_URL", "redis://localhost:6379/0")
    return redis.Redis.from_url(url, decode_responses=True)


def get_redis() -> Generator[redis.Redis, None, None]:
    """Yield the shared Redis client. Override in tests via dependency_overrides."""
    yield _build_redis()
