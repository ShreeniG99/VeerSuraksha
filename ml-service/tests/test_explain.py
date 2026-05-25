"""
T17 — SHAP explanation stub tests.

Verifies the explain() contract:
  - Returns ShapToken list ordered by descending |importance|.
  - Importance polarity tracks p_fake (positive FAKE bias → positive tokens).
  - Empty transcript → empty list.
  - Capped at _MAX_TOKENS.
"""

from __future__ import annotations

import os

import pytest

os.environ.setdefault("EXPLAIN_STUB", "1")

from app.pipeline.classify import ClassifyResult, LabelScore  # noqa: E402
from app.pipeline.explain import ShapToken, _MAX_TOKENS, explain  # noqa: E402


def _make_cls(p_fake: float) -> ClassifyResult:
    return ClassifyResult(
        p_fake=p_fake,
        max_class_prob=max(p_fake, 1 - p_fake),
        labels=[LabelScore("FAKE", p_fake), LabelScore("REAL", 1 - p_fake)],
    )


# ── Basic contract ────────────────────────────────────────────────────────────


def test_explain_returns_list_of_shap_tokens() -> None:
    """explain() returns a list of ShapToken dataclass instances."""
    text = "இந்த வதந்தி செய்தி தவறான தகவல்"
    tokens = explain(text, _make_cls(0.8))

    assert isinstance(tokens, list)
    assert all(isinstance(t, ShapToken) for t in tokens)
    assert len(tokens) > 0


def test_explain_empty_transcript_returns_empty_list() -> None:
    """Empty or whitespace-only transcript → empty list (no tokens to explain)."""
    for text in ("", "   ", "\t\n"):
        tokens = explain(text, _make_cls(0.8))
        assert tokens == [], f"Expected [] for {text!r}, got {tokens}"


def test_explain_capped_at_max_tokens() -> None:
    """Transcripts with more than _MAX_TOKENS words are truncated."""
    long_text = " ".join([f"token{i}" for i in range(_MAX_TOKENS + 10)])
    tokens = explain(long_text, _make_cls(0.7))
    assert len(tokens) <= _MAX_TOKENS


# ── Ordering ──────────────────────────────────────────────────────────────────


def test_explain_ordered_by_abs_importance() -> None:
    """Tokens are returned in descending |importance| order."""
    text = "அவசரநிலை செய்தி பரவல் வதந்தி கலவரம்"
    tokens = explain(text, _make_cls(0.9))

    importances = [abs(t.importance) for t in tokens]
    assert importances == sorted(importances, reverse=True), (
        "ShapTokens must be sorted by descending |importance|"
    )


# ── Polarity ──────────────────────────────────────────────────────────────────


def test_explain_fake_bias_gives_positive_importances() -> None:
    """High p_fake (strongly FAKE) → first token has positive importance."""
    text = "தவறான செய்தி வதந்தி"
    tokens = explain(text, _make_cls(0.95))

    # max_importance = (0.95 - 0.5) * 2 = 0.9; first token should be positive
    assert tokens[0].importance > 0, (
        f"Expected positive importance for high p_fake; got {tokens[0].importance}"
    )


def test_explain_real_bias_gives_negative_importances() -> None:
    """Low p_fake (strongly REAL) → first token has negative importance."""
    text = "உண்மை தகவல் சரியான"
    tokens = explain(text, _make_cls(0.05))

    # max_importance = (0.05 - 0.5) * 2 = -0.9; first token should be negative
    assert tokens[0].importance < 0, (
        f"Expected negative importance for low p_fake; got {tokens[0].importance}"
    )


def test_explain_ambiguous_gives_near_zero_importances() -> None:
    """p_fake ≈ 0.5 → importances close to zero (model is uncertain)."""
    text = "இது ஒரு வாக்கியம்"
    tokens = explain(text, _make_cls(0.5))

    for t in tokens:
        assert abs(t.importance) < 0.1, (
            f"Expected near-zero importance for ambiguous p_fake; got {t.importance}"
        )


# ── Integration with score ─────────────────────────────────────────────────────


def test_explain_tokens_match_transcript_words() -> None:
    """Every returned token is a word from the original transcript."""
    text = "அவசரநிலை வெள்ளம் தீவிரவாதம்"
    words = set(text.split())
    tokens = explain(text, _make_cls(0.75))

    for t in tokens:
        assert t.token in words, (
            f"Token {t.token!r} not found in transcript words {words}"
        )
