"""
Classification stage — ensemble fake-news detector.

STUB for T10: returns hard-coded probabilities so the pipeline can run end-to-end
before the LoRA fine-tunes (T14/T15) and ensemble wiring (T16) are ready.

Production ensemble (T16):
  - Model A: google/muril-large-cased  (LoRA, T14)
  - Model B: FacebookAI/xlm-roberta-large (LoRA, T15)
  - Fusion:  weighted soft-vote; max_class_prob < 0.60 → UNVERIFIED

The public contract (ClassifyResult dataclass) is the interface.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class LabelScore:
    label: str   # "FAKE" | "REAL"
    prob: float  # 0..1


@dataclass
class ClassifyResult:
    p_fake: float                       # P(fake) from ensemble soft-vote
    max_class_prob: float               # highest single-class probability
    labels: list[LabelScore] = field(default_factory=list)
    model_version: str = "stub"


def classify(transcript: str, lang: str = "ta") -> ClassifyResult:
    """
    Run the ensemble classifier on *transcript*.

    Returns ClassifyResult with p_fake, max_class_prob, and per-class probabilities.
    If max_class_prob < 0.60 the caller must treat the result as UNVERIFIED.

    STUB: returns a canned moderate-risk result regardless of input.
    T16 will run MuRIL + XLM-R ensembled soft-vote.
    """
    # TODO T16: load adapter weights (T14/T15), run forward pass, soft-vote.
    return ClassifyResult(
        p_fake=0.72,
        max_class_prob=0.85,
        labels=[
            LabelScore(label="FAKE", prob=0.72),
            LabelScore(label="REAL", prob=0.28),
        ],
        model_version="stub",
    )
