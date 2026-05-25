"""
Content velocity — Redis sorted-set sliding-window counter.

DSA design (per CLAUDE.md):
  Structure:  Redis sorted set per content_hash
  Score:      Unix timestamp (float) of each submission
  Operations: O(log n) ZADD + ZREMRANGEBYSCORE + ZCOUNT
  Auto-expire: key TTL = 2× window so keys disappear when content goes quiet

velocity = min(count_in_window / _MAX_COUNT, 1.0)

  0.0 = never seen before (or first submission)
  1.0 = _MAX_COUNT or more submissions in the past hour

The velocity is fed into the risk formula (score.py):
  risk = clamp(p_fake * severity * (1 + 0.3 * velocity), 0, 1)

Usage in tasks.py (T17):
  from app.pipeline.velocity import get_velocity, record_submission
  from app.pipeline.dedup import content_hash

  ch = content_hash(dedup_key)
  velocity = get_velocity(redis_client, ch)
  score_result = score(classify_result, crisis_level, velocity=velocity)
  # ... build result ...
  record_submission(redis_client, ch)   # record AFTER scoring
"""

from __future__ import annotations

import time
import uuid
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import redis as _redis_t

_WINDOW_SECS: int = 3_600   # 1-hour sliding window
_MAX_COUNT:   int = 100     # submissions at which velocity saturates to 1.0
_KEY_PREFIX:  str = "vel"
_KEY_TTL:     int = _WINDOW_SECS * 2   # key expires after 2× the window


def _vel_key(content_hash: str) -> str:
    return f"{_KEY_PREFIX}:{content_hash}"


def record_submission(r: "_redis_t.Redis", content_hash: str) -> None:
    """
    Record one submission of *content_hash* in the velocity window.

    Pipeline:
      1. Prune entries older than _WINDOW_SECS (ZREMRANGEBYSCORE).
      2. Add this submission with score = current timestamp (ZADD).
      3. Refresh the key TTL (EXPIRE).

    All three operations are pipelined (non-transactional; safe for concurrent
    workers — worst case is a race on the prune step, adding at most one stale
    entry that is pruned on the next call).
    """
    key = _vel_key(content_hash)
    now = time.time()
    cutoff = now - _WINDOW_SECS

    pipe = r.pipeline(transaction=False)
    pipe.zremrangebyscore(key, "-inf", cutoff)
    pipe.zadd(key, {str(uuid.uuid4()): now})
    pipe.expire(key, _KEY_TTL)
    pipe.execute()


def get_velocity(r: "_redis_t.Redis", content_hash: str) -> float:
    """
    Return normalised velocity in [0.0, 1.0] for *content_hash*.

    Counts entries within the past _WINDOW_SECS via ZCOUNT (O(log n)).
    Returns 0.0 if the key does not exist (content never seen).
    """
    key = _vel_key(content_hash)
    now = time.time()
    cutoff = now - _WINDOW_SECS
    count = r.zcount(key, cutoff, "+inf")
    return min(int(count) / _MAX_COUNT, 1.0)
