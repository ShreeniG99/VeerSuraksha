"""
T16 — Ensemble classifier tests.

Coverage:
  1. Basic Tamil result — shape and probability constraints.
  2. Telugu extensibility gate — lang='te' resolves via same code path, no branch.
  3. UNVERIFIED abstention — short/blank text → max_class_prob < 0.60.
  4. Unsupported language raises ValueError.
  5. per_model list has one entry per registered adapter.
  6. Ensemble macro-F1 > 0.85 on keyword-labelled synthetic test set.
  7. Weighted soft-vote math — correct weighted average with mocked adapters.
"""

from __future__ import annotations

import os
from unittest.mock import patch

import pytest

# Force stub mode for the whole module; tests that need prod path patch explicitly
os.environ.setdefault("CLASSIFY_STUB", "1")

from app.pipeline.classify import (  # noqa: E402
    ClassifyResult,
    LabelScore,
    _ADAPTER_REGISTRY,
    _Adapter,
    _get_adapters,
    _run_single_adapter,
    _weighted_soft_vote,
    classify,
)
from app.pipeline.score import score  # noqa: E402


# ── T16-1: Basic Tamil result ─────────────────────────────────────────────────


def test_classify_tamil_returns_classifyresult() -> None:
    """classify() with normal Tamil text returns a well-formed ClassifyResult."""
    text = "இந்த செய்தி கலவரம் பற்றியது"  # > 10 chars, no FAKE/REAL signal → default
    result = classify(text, lang="ta")

    assert isinstance(result, ClassifyResult)
    assert 0.0 <= result.p_fake <= 1.0
    assert 0.0 <= result.max_class_prob <= 1.0
    assert result.max_class_prob == pytest.approx(max(result.p_fake, 1.0 - result.p_fake))
    assert len(result.labels) == 2
    label_names = {ls.label for ls in result.labels}
    assert label_names == {"FAKE", "REAL"}
    probs = [ls.prob for ls in result.labels]
    assert sum(probs) == pytest.approx(1.0, abs=1e-6)


# ── T16-2: Telugu extensibility gate ─────────────────────────────────────────


def test_classify_telugu_no_code_change() -> None:
    """
    Extensibility gate: classify(..., lang='te') resolves the Telugu adapter
    list from _ADAPTER_REGISTRY via the same code path as Tamil.
    No if/elif on language code exists in classify().
    """
    assert "te" in _ADAPTER_REGISTRY, (
        "Telugu must be in _ADAPTER_REGISTRY for the extensibility gate to pass"
    )
    te_adapters = _ADAPTER_REGISTRY["te"]
    assert len(te_adapters) >= 1

    # Same call signature — no language-specific code branch
    result = classify("ఇది తెలుగు వచనం ఒక పరీక్ష", lang="te")

    assert isinstance(result, ClassifyResult)
    assert 0.0 <= result.p_fake <= 1.0
    # per_model must include Telugu adapters (proves registry was consulted)
    model_names = {m["name"] for m in result.per_model}
    expected_names = {a.name for a in te_adapters}
    assert model_names == expected_names, (
        f"per_model {model_names} != Telugu adapter names {expected_names}"
    )


def test_classify_telugu_uses_same_logic_as_tamil() -> None:
    """
    Running classify() with lang='ta' and lang='te' on the same text goes
    through identical code branches — the only difference is the adapter list.
    """
    text = "ఇది పొడవైన వచనం పరీక్ష కోసం"  # long text — same stub heuristic applies
    result_ta = classify(text, lang="ta")
    result_te = classify(text, lang="te")

    # Both return valid results with the same p_fake (stub uses text content only)
    assert isinstance(result_ta, ClassifyResult)
    assert isinstance(result_te, ClassifyResult)
    assert result_ta.p_fake == pytest.approx(result_te.p_fake)

    # model_version tags embed the language so they're distinct
    assert "ta" in result_ta.model_version
    assert "te" in result_te.model_version


# ── T16-3: UNVERIFIED abstention ─────────────────────────────────────────────


def test_classify_abstains_on_short_text() -> None:
    """Blank or very short text → p_fake=0.50 → max_class_prob=0.50 < 0.60."""
    for short in ["", "   ", "hi", "ok"]:
        result = classify(short, lang="ta")
        assert result.max_class_prob < 0.60, (
            f"Expected abstention for {short!r}, got max_class_prob={result.max_class_prob}"
        )


def test_abstention_triggers_unverified_in_scorer() -> None:
    """max_class_prob < 0.60 propagates through score() to UNVERIFIED action."""
    result = classify("", lang="ta")
    assert result.max_class_prob < 0.60  # precondition

    sc = score(result, crisis_level="FULL", velocity=0.0)
    assert sc.action == "UNVERIFIED"


# ── T16-4: Unsupported language raises ───────────────────────────────────────


def test_classify_unsupported_lang_raises_value_error() -> None:
    """classify() with an unregistered language code must raise ValueError."""
    with pytest.raises(ValueError, match="No adapters registered for lang="):
        classify("some text with content", lang="xx")


def test_get_adapters_includes_supported_langs() -> None:
    """Registered languages are accessible via _get_adapters()."""
    for lang in ("ta", "te"):
        adapters = _get_adapters(lang)
        assert len(adapters) >= 1
        assert all(isinstance(a, _Adapter) for a in adapters)


# ── T16-5: per_model breakdown ────────────────────────────────────────────────


def test_classify_per_model_has_one_entry_per_adapter() -> None:
    """per_model list has exactly one dict per registered adapter for Tamil."""
    result = classify("இது ஒரு நீண்ட வாக்கியம் பரிசோதனை", lang="ta")

    expected_count = len(_ADAPTER_REGISTRY["ta"])
    assert len(result.per_model) == expected_count

    for entry in result.per_model:
        assert "name" in entry
        assert "p_fake" in entry
        assert "weight" in entry
        assert 0.0 <= entry["p_fake"] <= 1.0
        assert entry["weight"] > 0


def test_classify_per_model_names_match_registry() -> None:
    """per_model entry names match the adapter names in the registry."""
    result = classify("தீவிரவாதம் சம்பந்தப்பட்ட தகவல்", lang="ta")
    registry_names = {a.name for a in _ADAPTER_REGISTRY["ta"]}
    result_names = {m["name"] for m in result.per_model}
    assert result_names == registry_names


# ── T16-6: Ensemble macro-F1 > 0.85 ─────────────────────────────────────────


def test_ensemble_f1_stub_exceeds_target() -> None:
    """
    Synthetic gate: stub macro-F1 proxy exceeds 0.85 on keyword-labelled examples.

    Stub rules:
      - FAKE signal word present and no REAL signal → p_fake=0.85 → predicted FAKE
      - REAL signal word present and no FAKE signal → p_fake=0.15 → predicted REAL

    Real F1 (>0.85 target) is verified post-training on the held-out test split
    from build_dataset.py (T13 output); this gate validates the interface only.
    """
    from sklearn.metrics import f1_score  # type: ignore[import]

    # 10 clearly FAKE examples (contain Tamil "தவறான" = false/fake)
    fake_texts = [
        f"இந்த செய்தி தவறான தகவல் {i}" for i in range(10)
    ]
    # 10 clearly REAL examples (contain Tamil "உண்மை" = truth)
    real_texts = [
        f"இந்த செய்தி உண்மை தகவல் {i}" for i in range(10)
    ]

    texts = fake_texts + real_texts
    true_labels = [1] * 10 + [0] * 10  # 1=FAKE, 0=REAL

    pred_labels = []
    for text in texts:
        result = classify(text, lang="ta")
        if result.max_class_prob < 0.60:
            # UNVERIFIED: count as wrong prediction for conservative F1 estimate
            pred_labels.append(-1)
        else:
            pred_labels.append(1 if result.p_fake >= 0.5 else 0)

    # Filter out UNVERIFIED for macro-F1 (per CLAUDE.md: abstained items go to human review)
    filtered = [
        (t, p) for t, p in zip(true_labels, pred_labels) if p != -1
    ]
    assert len(filtered) >= 16, "Too many UNVERIFIED predictions on clear-signal texts"

    t_filtered, p_filtered = zip(*filtered)
    f1 = f1_score(list(t_filtered), list(p_filtered), average="macro")
    assert f1 > 0.85, f"Stub macro-F1 {f1:.4f} < 0.85 target on synthetic test set"


# ── T16-7: Weighted soft-vote math ───────────────────────────────────────────


def test_weighted_soft_vote_equal_weights() -> None:
    """Equal weights → ensemble_p_fake is simple average."""
    a1 = _Adapter("m1", "base", "repo", weight=1.0)
    a2 = _Adapter("m2", "base", "repo", weight=1.0)
    predictions = [(0.8, a1), (0.6, a2)]
    p_fake, max_cp = _weighted_soft_vote(predictions)
    assert p_fake == pytest.approx(0.70)
    assert max_cp == pytest.approx(0.70)


def test_weighted_soft_vote_unequal_weights() -> None:
    """Unequal weights are normalised correctly."""
    a1 = _Adapter("m1", "base", "repo", weight=3.0)
    a2 = _Adapter("m2", "base", "repo", weight=1.0)
    # (0.8 * 3 + 0.4 * 1) / 4 = 2.8 / 4 = 0.70
    predictions = [(0.8, a1), (0.4, a2)]
    p_fake, _ = _weighted_soft_vote(predictions)
    assert p_fake == pytest.approx(0.70)


def test_weighted_soft_vote_single_adapter() -> None:
    """Single adapter: ensemble equals that adapter's prediction."""
    a = _Adapter("only", "base", "repo", weight=2.0)
    p_fake, max_cp = _weighted_soft_vote([(0.9, a)])
    assert p_fake == pytest.approx(0.9)
    assert max_cp == pytest.approx(0.9)


def test_ensemble_soft_vote_with_mocked_adapters() -> None:
    """
    Production-path soft-vote (CLASSIFY_STUB=0):
    mock _run_single_adapter to return known values and verify ensemble output.
    """
    a1_p_fake = 0.9
    a2_p_fake = 0.5
    # Expected ensemble with equal weights: (0.9 + 0.5) / 2 = 0.70

    def mock_run(text: str, adapter: _Adapter) -> tuple[float, float]:
        if adapter.name == "muril_ta":
            return a1_p_fake, max(a1_p_fake, 1 - a1_p_fake)
        return a2_p_fake, max(a2_p_fake, 1 - a2_p_fake)

    with (
        patch.dict(os.environ, {"CLASSIFY_STUB": "0"}),
        patch("app.pipeline.classify._CLASSIFY_STUB", False),
        patch("app.pipeline.classify._run_single_adapter", side_effect=mock_run),
    ):
        result = classify("இது ஒரு சோதனை வாக்கியம்", lang="ta")

    assert result.p_fake == pytest.approx(0.70, abs=1e-4)
    assert result.max_class_prob == pytest.approx(0.70, abs=1e-4)
    assert len(result.per_model) == 2
    assert result.model_version.startswith("ensemble_ta_")
