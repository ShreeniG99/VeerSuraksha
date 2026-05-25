"""
Bloom-filter dedup — pre-ASR content deduplication.

Design (per CLAUDE.md DSA table):
  Target FP rate (p):   1%  — a false positive is "safe re-check", not a block
  Expected items (n):   100,000
  Bit-array size (m):   ceil(-n·ln(p) / ln(2)²)  ≈ 958,507 bits
  Hash functions (k):   round(m/n · ln(2))         = 7

Hash derivation — double-hashing over SHA-256:
  h_i(x) = (h1(x) + i · h2(x)) mod m
  h1 = lower 64 bits of SHA-256 hex
  h2 = upper 64 bits of SHA-256 hex  (clamped to ≥ 1 to avoid zero step)

Redis keys:
  bloom:content              — bit array (no TTL; grows monotonically)
  dedup:result:<hex>         — JSON-serialised pipeline result (TTL 24 h)

FP semantics:
  A FP means is_probable_duplicate() returns True for content never seen before.
  The caller must then try get_cached_result(); if that returns None (no cache
  entry) it knows it is a FP and should run the full pipeline.  The Bloom filter
  never causes a silent skip — it only provides an early-exit hint.
"""

from __future__ import annotations

import hashlib
import json
import math

import redis as _redis

# ── Filter parameters ─────────────────────────────────────────────────────────

_P: float = 0.01        # target false-positive rate
_N: int   = 100_000     # expected item count

_M: int = math.ceil(-_N * math.log(_P) / (math.log(2) ** 2))   # 958 507
_K: int = round(_M / _N * math.log(2))                          # 7

_BLOOM_KEY          = "bloom:content"
_RESULT_PREFIX      = "dedup:result:"
_RESULT_TTL: int    = 86_400   # 24 hours


# ── Core helpers ──────────────────────────────────────────────────────────────

def content_hash(content: str) -> str:
    """Return the SHA-256 hex digest of *content*."""
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def _bit_positions(hex_digest: str) -> list[int]:
    """
    Derive *_K* bit positions from a SHA-256 hex digest using double-hashing.

    Uses the first 16 hex chars as h1 and the next 16 as h2 so the two values
    are computed from different halves of the digest rather than derived from
    each other, giving better independence.
    """
    h1 = int(hex_digest[:16], 16) % _M
    h2 = int(hex_digest[16:32], 16) % _M or 1   # clamp to ≥ 1
    return [(h1 + i * h2) % _M for i in range(_K)]


# ── Public API ────────────────────────────────────────────────────────────────

def is_probable_duplicate(r: _redis.Redis, content: str) -> bool:
    """
    Return True if *content* was probably seen before (Bloom membership test).

    A True result may be a 1% false positive; the caller must verify via
    get_cached_result() before deciding to skip the pipeline.
    A False result is definitive: content has never been seen.
    """
    digest = content_hash(content)
    positions = _bit_positions(digest)
    for pos in positions:
        if not r.getbit(_BLOOM_KEY, pos):
            return False
    return True


def mark_seen(r: _redis.Redis, content: str) -> str:
    """
    Record *content* in the Bloom filter.
    Returns the hex digest (so the caller can use it for caching without
    recomputing the hash).
    """
    digest = content_hash(content)
    positions = _bit_positions(digest)
    pipe = r.pipeline(transaction=False)
    for pos in positions:
        pipe.setbit(_BLOOM_KEY, pos, 1)
    pipe.execute()
    return digest


def get_cached_result(r: _redis.Redis, content: str) -> dict | None:
    """
    Return the cached pipeline result for *content*, or None if not present.
    A None return after is_probable_duplicate()→True signals a false positive.
    """
    digest = content_hash(content)
    raw: str | None = r.get(f"{_RESULT_PREFIX}{digest}")  # type: ignore[assignment]
    if raw is None:
        return None
    return json.loads(raw)  # type: ignore[arg-type]


def cache_result(r: _redis.Redis, content: str, result: dict) -> None:
    """Store *result* in Redis keyed by the content hash (TTL = 24 h)."""
    digest = content_hash(content)
    r.set(f"{_RESULT_PREFIX}{digest}", json.dumps(result), ex=_RESULT_TTL)
