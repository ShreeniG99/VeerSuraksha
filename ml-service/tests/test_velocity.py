"""
T17 — Velocity sliding-window + rumour index tests.

Uses fakeredis for in-memory Redis (real ZADD/ZCOUNT/EXPIRE semantics).
"""

from __future__ import annotations

import time
from unittest.mock import patch

import fakeredis
import pytest

from app.pipeline.velocity import (
    _MAX_COUNT,
    _WINDOW_SECS,
    get_velocity,
    record_submission,
)
from app.pipeline.rumour import match_rumour, register_rumour

_HASH_A = "a" * 64   # synthetic SHA-256 hex
_HASH_B = "b" * 64


# ── Velocity — basic ──────────────────────────────────────────────────────────


def test_velocity_zero_for_unseen_hash() -> None:
    """Content never submitted → velocity 0.0."""
    r = fakeredis.FakeRedis(decode_responses=True)
    assert get_velocity(r, _HASH_A) == 0.0


def test_velocity_increments_after_record() -> None:
    """Each record_submission increases the count by 1."""
    r = fakeredis.FakeRedis(decode_responses=True)

    record_submission(r, _HASH_A)
    v1 = get_velocity(r, _HASH_A)

    record_submission(r, _HASH_A)
    v2 = get_velocity(r, _HASH_A)

    assert v2 > v1
    assert v1 == pytest.approx(1 / _MAX_COUNT)
    assert v2 == pytest.approx(2 / _MAX_COUNT)


def test_velocity_saturates_at_one() -> None:
    """After _MAX_COUNT submissions, velocity is capped at 1.0."""
    r = fakeredis.FakeRedis(decode_responses=True)
    for _ in range(_MAX_COUNT + 10):
        record_submission(r, _HASH_A)
    assert get_velocity(r, _HASH_A) == pytest.approx(1.0)


def test_velocity_isolated_per_hash() -> None:
    """Two different hashes have independent counters."""
    r = fakeredis.FakeRedis(decode_responses=True)
    for _ in range(5):
        record_submission(r, _HASH_A)
    record_submission(r, _HASH_B)

    assert get_velocity(r, _HASH_A) == pytest.approx(5 / _MAX_COUNT)
    assert get_velocity(r, _HASH_B) == pytest.approx(1 / _MAX_COUNT)


def test_velocity_prunes_old_entries() -> None:
    """
    Entries older than _WINDOW_SECS are pruned; they do not contribute
    to the count.  We patch time.time to simulate elapsed time.
    """
    r = fakeredis.FakeRedis(decode_responses=True)
    fake_now = time.time()

    # Record 3 submissions "in the past" (> window ago)
    with patch("app.pipeline.velocity.time") as mock_time:
        mock_time.time.return_value = fake_now - _WINDOW_SECS - 10
        for _ in range(3):
            record_submission(r, _HASH_A)

    # Current velocity check: stale entries are outside the window
    with patch("app.pipeline.velocity.time") as mock_time:
        mock_time.time.return_value = fake_now
        velocity = get_velocity(r, _HASH_A)

    # ZCOUNT uses time range [cutoff, +inf]; old entries are outside
    assert velocity == pytest.approx(0.0)


def test_velocity_within_window_is_counted() -> None:
    """Fresh entries (within window) ARE counted."""
    r = fakeredis.FakeRedis(decode_responses=True)
    fake_now = time.time()

    # 2 old (outside window), 3 fresh (inside window)
    with patch("app.pipeline.velocity.time") as mock_time:
        mock_time.time.return_value = fake_now - _WINDOW_SECS - 1
        for _ in range(2):
            record_submission(r, _HASH_A)

    with patch("app.pipeline.velocity.time") as mock_time:
        mock_time.time.return_value = fake_now
        for _ in range(3):
            record_submission(r, _HASH_A)
        velocity = get_velocity(r, _HASH_A)

    assert velocity == pytest.approx(3 / _MAX_COUNT)


# ── Velocity in risk scoring ───────────────────────────────────────────────────


def test_velocity_boosts_risk() -> None:
    """Higher velocity lifts risk score (same p_fake, higher velocity → higher risk)."""
    from app.pipeline.classify import ClassifyResult, LabelScore
    from app.pipeline.score import score

    cls = ClassifyResult(
        p_fake=0.6,
        max_class_prob=0.6,
        labels=[LabelScore("FAKE", 0.6), LabelScore("REAL", 0.4)],
    )

    sc_low  = score(cls, crisis_level="MODERATE", velocity=0.0)
    sc_high = score(cls, crisis_level="MODERATE", velocity=1.0)

    assert sc_high.risk > sc_low.risk
    # With velocity=1.0: 0.6 * 1.0 * (1 + 0.3*1) = 0.78 → SOFT_BLOCK
    assert sc_high.risk == pytest.approx(0.6 * 1.0 * 1.3, abs=1e-6)
    assert sc_high.action == "SOFT_BLOCK"


def test_velocity_zero_preserves_base_risk() -> None:
    """velocity=0.0 leaves risk at p_fake * severity (no boost)."""
    from app.pipeline.classify import ClassifyResult, LabelScore
    from app.pipeline.score import score

    cls = ClassifyResult(
        p_fake=0.5,
        max_class_prob=0.5,
        labels=[LabelScore("FAKE", 0.5), LabelScore("REAL", 0.5)],
    )
    # max_class_prob=0.5 < 0.60 → UNVERIFIED; velocity has no effect
    sc = score(cls, crisis_level="MODERATE", velocity=0.0)
    assert sc.action == "UNVERIFIED"


# ── Rumour index ──────────────────────────────────────────────────────────────


def test_match_rumour_returns_none_when_absent() -> None:
    """No rumour registered → match returns None."""
    r = fakeredis.FakeRedis(decode_responses=True)
    assert match_rumour(r, _HASH_A) is None


def test_match_rumour_returns_id_after_register() -> None:
    """Registered rumour can be looked up by content hash."""
    r = fakeredis.FakeRedis(decode_responses=True)
    register_rumour(r, _HASH_A, "rumour-001")
    result = match_rumour(r, _HASH_A)
    assert result == "rumour-001"


def test_rumour_isolated_per_hash() -> None:
    """Two hashes do not collide in the rumour index."""
    r = fakeredis.FakeRedis(decode_responses=True)
    register_rumour(r, _HASH_A, "rumour-A")
    assert match_rumour(r, _HASH_B) is None
    assert match_rumour(r, _HASH_A) == "rumour-A"
