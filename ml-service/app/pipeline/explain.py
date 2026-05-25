"""
SHAP explanation stage.

Production path (T17 / Kaggle GPU):
  shap.Explainer over ensemble logits — model-agnostic SHAP.
  Returns per-WordPiece token importance ordered by descending |importance|.
  Positive importance → pushes toward FAKE; negative → toward REAL.

Stub behaviour (EXPLAIN_STUB=1, default):
  Per-whitespace-token importance derived from p_fake and token position.
  The sign and magnitude scale with p_fake so the dashboard renders
  a meaningful heat-map without a GPU:

    max_importance  =  (p_fake - 0.5) × 2     # ∈ [-1.0, +1.0]
    importance[i]   =  max_importance × decay  # decays with position

  Tokens are returned in descending |importance| order.
  capped at _MAX_TOKENS to keep the response payload small.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass

from app.pipeline.classify import ClassifyResult

logger = logging.getLogger(__name__)

_EXPLAIN_STUB: bool = os.environ.get("EXPLAIN_STUB", "1") == "1"
_MAX_TOKENS:   int  = 20   # cap for dashboard rendering


@dataclass
class ShapToken:
    token: str
    importance: float   # signed; positive = toward FAKE, negative = toward REAL


# ── Stub path ─────────────────────────────────────────────────────────────────


def _stub_explain(transcript: str, classify_result: ClassifyResult) -> list[ShapToken]:
    """
    Synthetic SHAP: importance decays linearly from position 0.
    Magnitude and sign derived from p_fake (calibrated to match real SHAP polarity).

    High p_fake (clearly FAKE) → large positive importances on early tokens.
    Low p_fake  (clearly REAL) → large negative importances on early tokens.
    Ambiguous   (p_fake ≈ 0.5) → importances near zero → sparse heat-map.
    """
    tokens = transcript.split()
    if not tokens:
        return []

    tokens = tokens[:_MAX_TOKENS]
    n = len(tokens)

    # Scale: (p_fake - 0.5) × 2 maps [0,1] → [-1.0, +1.0]
    max_imp = (classify_result.p_fake - 0.5) * 2.0

    result = [
        ShapToken(
            token=token,
            importance=round(max_imp * max(0.0, 1.0 - i / n), 4),
        )
        for i, token in enumerate(tokens)
    ]

    # Order by descending |importance| (most explanatory first)
    result.sort(key=lambda s: abs(s.importance), reverse=True)
    return result


# ── Production path ───────────────────────────────────────────────────────────


def _prod_explain(transcript: str, classify_result: ClassifyResult) -> list[ShapToken]:
    """
    Real SHAP over ensemble logits.  Requires GPU + T16 adapters.

    Expected usage:
        import shap
        from app.pipeline.classify import _get_adapters, _run_single_adapter

        adapters = _get_adapters(lang)

        def predict(texts):
            # returns shape (n_texts, 2) — [P(REAL), P(FAKE)]
            ...

        masker = shap.maskers.Text(tokenizer)
        explainer = shap.Explainer(predict, masker)
        sv = explainer([transcript])
        tokens      = sv.data[0]
        importances = sv.values[0][:, 1]   # FAKE-class column
        result = [ShapToken(t, float(v)) for t, v in zip(tokens, importances)]
        result.sort(key=lambda s: abs(s.importance), reverse=True)
        return result[:_MAX_TOKENS]
    """
    raise NotImplementedError(
        "SHAP explainer requires GPU + ensemble models (T17, Kaggle)"
    )


# ── Public entry point ────────────────────────────────────────────────────────


def explain(transcript: str, classify_result: ClassifyResult) -> list[ShapToken]:
    """
    Generate token-level SHAP importance scores for *transcript*.

    Args:
        transcript:      Post-ASR text or direct text input.
        classify_result: Classification output; p_fake drives importance polarity.

    Returns:
        List of ShapToken ordered by descending |importance|, capped at
        _MAX_TOKENS entries.  Empty list if transcript has no tokens.
    """
    if _EXPLAIN_STUB:
        return _stub_explain(transcript, classify_result)
    return _prod_explain(transcript, classify_result)
