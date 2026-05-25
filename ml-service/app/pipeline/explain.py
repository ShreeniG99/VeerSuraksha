"""
SHAP explanation stage.

STUB for T10: returns a hard-coded token importance list so the dashboard
(T18/T19) can render the SHAP view before real model inference is available.

T17 replaces this with:
  - shap.Explainer over ensemble logits (model-agnostic SHAP)
  - Returns importance weights per wordpiece token
  - Integrated with the MuRIL + XLM-R ensemble logits from T16

The public contract (ShapToken dataclass) is the interface.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.pipeline.classify import ClassifyResult


@dataclass
class ShapToken:
    token: str
    importance: float  # signed; positive = pushes toward FAKE, negative = toward REAL


def explain(transcript: str, classify_result: ClassifyResult) -> list[ShapToken]:
    """
    Generate token-level SHAP importance scores for the given transcript.

    Args:
        transcript:      The text to explain (post-ASR or direct input).
        classify_result: Classification output (logits used for SHAP background).

    Returns:
        List of ShapToken ordered by descending |importance|.

    STUB: splits the transcript into whitespace tokens and assigns synthetic
    importance values.  T17 will run real SHAP over ensemble logits.
    """
    # TODO T17: run shap.Explainer over ensemble logits.
    tokens = transcript.split()
    if not tokens:
        return []

    # Synthetic importance: decreasing from 0.5 to −0.1, spread over tokens
    step = 0.6 / max(len(tokens), 1)
    return [
        ShapToken(token=t, importance=round(0.5 - i * step, 3))
        for i, t in enumerate(tokens)
    ]
