"""
Risk-scoring stage.

Implements the exact formula from CLAUDE.md (Safety Principle 1):

    raw      = P(fake) from ensemble soft-vote
    severity = {soft:0.8, moderate:1.0, full:1.3}[crisis_level]
    velocity = normalised forwards-in-window (0..1); Redis sliding-window in T17
    risk     = clamp(raw * severity * (1 + 0.3 * velocity), 0, 1)

    <0.45    → LOG
    0.45–0.70 → FLAG
    0.70–0.85 → SOFT_BLOCK + human review
    ≥0.85    → HARD_BLOCK + senior trail

    max_class_prob < 0.60 → UNVERIFIED (no action, human review)
    SOS / verified-gov   → ALWAYS_PASS (enforced in app-api layer, not here)

The ML service computes risk so the dashboard can display it alongside the
SHAP explanation.  The app-api RestrictionService independently applies the same
formula for enforcement; they are intentionally parallel — the ML result is
advisory, the app-api decision is authoritative.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.pipeline.classify import ClassifyResult

_SEVERITY: dict[str, float] = {
    "SOFT": 0.8,
    "MODERATE": 1.0,
    "FULL": 1.3,
}

_UNVERIFIED_THRESHOLD = 0.60


@dataclass
class ScoreResult:
    risk: float     # clamped to [0, 1]
    action: str     # LOG | FLAG | SOFT_BLOCK | HARD_BLOCK | UNVERIFIED
    p_fake: float
    max_class_prob: float
    crisis_level: str


def _clamp(value: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, value))


def _risk_to_action(risk: float) -> str:
    """Map a computed risk score to an action label.

    Boundary at 0.85 is closed upper bound:
    risk == 0.85 → HARD_BLOCK (matches CLAUDE.md operational intent; same as app-api).
    """
    if risk < 0.45:
        return "LOG"
    if risk < 0.70:
        return "FLAG"
    if risk < 0.85:
        return "SOFT_BLOCK"
    return "HARD_BLOCK"


def score(
    classify_result: ClassifyResult,
    crisis_level: str = "SOFT",
    velocity: float = 0.0,  # TODO T17: replace with Redis sliding-window value
) -> ScoreResult:
    """
    Compute risk score from classification output.

    Args:
        classify_result: Output of the ensemble classifier.
        crisis_level:    Current crisis level ("SOFT" | "MODERATE" | "FULL").
        velocity:        Normalised forwarding velocity from Redis sorted-set (0..1).
                         Hardcoded to 0.0 until T17 wires the sliding window.

    Returns:
        ScoreResult with risk, action, and input probabilities for audit.
    """
    p_fake = classify_result.p_fake
    max_class_prob = classify_result.max_class_prob

    # Low-confidence classifier result → human review, no auto-action
    if max_class_prob < _UNVERIFIED_THRESHOLD:
        return ScoreResult(
            risk=p_fake,
            action="UNVERIFIED",
            p_fake=p_fake,
            max_class_prob=max_class_prob,
            crisis_level=crisis_level,
        )

    severity = _SEVERITY.get(crisis_level, 1.0)
    risk = _clamp(p_fake * severity * (1.0 + 0.3 * velocity))

    return ScoreResult(
        risk=risk,
        action=_risk_to_action(risk),
        p_fake=p_fake,
        max_class_prob=max_class_prob,
        crisis_level=crisis_level,
    )
