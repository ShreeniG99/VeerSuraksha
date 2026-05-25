"""
Rumour index — known-misinformation hash lookup.

When a human reviewer confirms a piece of content as a known rumour (T19),
its content_hash is written to Redis with an opaque rumour_id:

    register_rumour(redis_client, content_hash, rumour_id)

Every subsequent pipeline run for the same content finds the entry via
match_rumour() and surfaces the matched_rumour_id in the API response,
allowing the dashboard to show "⚠ matches known rumour #<id>".

Redis key scheme:
    rumour:<content_hash>  → rumour_id string (no TTL — permanent)

Stub behaviour:
    No rumour index is populated until T19 wires the reviewer workflow.
    match_rumour() returns None for all content (correct — no false blocks).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import redis as _redis_t

_RUMOUR_PREFIX = "rumour"


def match_rumour(r: "_redis_t.Redis", content_hash: str) -> str | None:
    """
    Return the rumour_id if *content_hash* matches a confirmed rumour, else None.

    A non-None return should be surfaced to the reviewer in the API response
    (PipelineResult.matched_rumour_id) — it does NOT trigger auto-block.
    """
    raw = r.get(f"{_RUMOUR_PREFIX}:{content_hash}")
    if raw is None:
        return None
    return raw if isinstance(raw, str) else raw.decode()


def register_rumour(r: "_redis_t.Redis", content_hash: str, rumour_id: str) -> None:
    """
    Mark *content_hash* as a confirmed rumour (called by T19 reviewer workflow).

    Args:
        content_hash: SHA-256 hex digest of the content (from dedup.content_hash).
        rumour_id:    Opaque identifier for the confirmed rumour record.
    """
    r.set(f"{_RUMOUR_PREFIX}:{content_hash}", rumour_id)
