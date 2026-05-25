"""
Classification stage — ensemble fake-news detector.

Production path (T16):
  Adapter registry maps BCP-47 language codes to ordered lists of adapter
  configs.  Adding a new language = one new entry in _ADAPTER_REGISTRY.
  classify() iterates _ADAPTER_REGISTRY[lang] — no code branch on language.

  Inference per adapter:
    1. Load 8-bit base model + LoRA weights from HF Hub (lazy, cached).
    2. Run forward pass → softmax → [P(REAL), P(FAKE)].
    3. Weighted soft-vote: ensemble_p_fake = Σ(w_i·p_fake_i) / Σ w_i.
    4. max_class_prob = max(P(REAL), P(FAKE)) on ensemble vector.
    5. max_class_prob < 0.60 → caller treats result as UNVERIFIED (Safety §4).

Stub behaviour (CLASSIFY_STUB=1, default):
  Returns keyword-derived synthetic predictions without GPU.
  Consults _ADAPTER_REGISTRY[lang] so the extensibility gate works
  identically in stub and production modes.

Language extensibility gate (CLAUDE.md requirement):
  Calling classify("text", lang="te") requires ZERO code changes —
  it resolves the Telugu adapter list from _ADAPTER_REGISTRY["te"].
  New language = new registry entry + trained adapters on HF Hub.
"""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass, field
from typing import NamedTuple

logger = logging.getLogger(__name__)

_CLASSIFY_STUB: bool = os.environ.get("CLASSIFY_STUB", "1") == "1"
_UNVERIFIED_THRESHOLD: float = 0.60  # mirrors score.py — do not change independently

# ── Adapter registry ──────────────────────────────────────────────────────────
# Extensibility gate: add language code + adapter list here.
# classify() does _ADAPTER_REGISTRY[lang] — never if/elif on language.


class _Adapter(NamedTuple):
    name: str           # human-readable label (appears in per_model breakdown)
    base: str           # HuggingFace base model ID
    repo: str           # HuggingFace Hub LoRA adapter repo (pushed by train_*.py)
    weight: float = 1.0  # soft-vote weight (unnormalised; sum ≠ 1 is fine)


_ADAPTER_REGISTRY: dict[str, list[_Adapter]] = {
    "ta": [
        _Adapter(
            "muril_ta",
            "google/muril-large-cased",
            "veersuraksha/muril-ta-lora",
        ),
        _Adapter(
            "xlmr_ta",
            "FacebookAI/xlm-roberta-large",
            "veersuraksha/xlmr-ta-lora",
        ),
    ],
    # Telugu extensibility gate — stub repos until T14/T15 Telugu fine-tunes land.
    # classify("text", lang="te") resolves this list; no code change needed.
    "te": [
        _Adapter(
            "muril_te",
            "google/muril-large-cased",
            "veersuraksha/muril-te-lora",
        ),
        _Adapter(
            "xlmr_te",
            "FacebookAI/xlm-roberta-large",
            "veersuraksha/xlmr-te-lora",
        ),
    ],
}

# ── Crisis / fact-check signal words used by the stub ────────────────────────
# These mirror the scraper's verdict language so stub predictions match
# the kind of text the real models will see.
_FAKE_SIGNALS: frozenset[str] = frozenset([
    "தவறான", "பொய்யான", "வதந்தி",   # Tamil fake signals
    "false", "fake", "misleading",    # English / transliterated
])
_REAL_SIGNALS: frozenset[str] = frozenset([
    "உண்மை", "சரியான",               # Tamil real signals
    "true", "verified", "confirmed",
])


# ── Result types (dataclasses — pipeline-internal; schemas.py has Pydantic mirrors)

@dataclass
class LabelScore:
    label: str   # "FAKE" | "REAL"
    prob: float  # 0..1


@dataclass
class ClassifyResult:
    p_fake: float                           # ensemble P(FAKE)
    max_class_prob: float                   # max(P(FAKE), P(REAL)) from ensemble
    labels: list[LabelScore] = field(default_factory=list)
    per_model: list[dict] = field(default_factory=list)  # per-adapter breakdown
    model_version: str = "stub"


# ── Helpers ───────────────────────────────────────────────────────────────────


def _get_adapters(lang: str) -> list[_Adapter]:
    """Resolve adapter list; raises ValueError for unregistered languages."""
    adapters = _ADAPTER_REGISTRY.get(lang)
    if not adapters:
        supported = ", ".join(sorted(_ADAPTER_REGISTRY))
        raise ValueError(
            f"No adapters registered for lang={lang!r}. "
            f"Supported: [{supported}]. "
            f"Add an entry to _ADAPTER_REGISTRY to support this language."
        )
    return adapters


def _weighted_soft_vote(
    adapter_probs: list[tuple[float, _Adapter]],
) -> tuple[float, float]:
    """
    Weighted soft-vote over per-adapter P(FAKE) values.

    Returns:
        (ensemble_p_fake, max_class_prob)
    """
    total_w = sum(a.weight for _, a in adapter_probs)
    ensemble_p_fake = sum(p * a.weight for p, a in adapter_probs) / total_w
    max_class_prob = max(ensemble_p_fake, 1.0 - ensemble_p_fake)
    return ensemble_p_fake, max_class_prob


# ── Stub path ─────────────────────────────────────────────────────────────────


def _stub_p_fake(text: str) -> float:
    """
    Keyword-heuristic P(FAKE) for stub mode.

    Rules (checked in order):
      1. Blank / very short (< 10 chars stripped) → 0.50  (ambiguous → UNVERIFIED)
      2. Contains a FAKE signal word               → 0.85
      3. Contains a REAL signal word               → 0.15
      4. Default                                   → 0.72

    This gives the F1 test a predictable signal without a GPU.
    """
    stripped = text.strip()
    if len(stripped) < 10:
        return 0.50

    lower = stripped.lower()
    has_fake = any(sig in lower for sig in _FAKE_SIGNALS)
    has_real = any(sig in lower for sig in _REAL_SIGNALS)

    if has_fake and not has_real:
        return 0.85
    if has_real and not has_fake:
        return 0.15
    return 0.72  # default: moderate risk


def _stub_classify(text: str, lang: str) -> ClassifyResult:
    """
    Synthetic ensemble result.  Consults _ADAPTER_REGISTRY[lang] so
    language extensibility is exercised identically in stub and prod modes.
    """
    adapters = _get_adapters(lang)  # raises ValueError for unsupported lang

    p_fake = _stub_p_fake(text)
    p_real = 1.0 - p_fake
    max_class_prob = max(p_fake, p_real)

    per_model = [
        {"name": a.name, "p_fake": round(p_fake, 4), "weight": a.weight}
        for a in adapters
    ]

    version_tag = "_".join(a.name for a in adapters)
    return ClassifyResult(
        p_fake=p_fake,
        max_class_prob=max_class_prob,
        labels=[
            LabelScore("FAKE", p_fake),
            LabelScore("REAL", p_real),
        ],
        per_model=per_model,
        model_version=f"stub_{lang}_{version_tag}",
    )


# ── Production path ───────────────────────────────────────────────────────────


def _run_single_adapter(text: str, adapter: _Adapter) -> tuple[float, float]:
    """
    Run one LoRA adapter and return (p_fake, max_class_prob).

    Raises NotImplementedError until HF Hub adapter repos are populated
    by train_muril.py / train_xlmr.py (T14/T15, Kaggle GPU).

    Expected production code:
        from transformers import AutoTokenizer, AutoModelForSequenceClassification
        from peft import PeftModel
        from transformers import BitsAndBytesConfig
        import torch, torch.nn.functional as F

        tok = AutoTokenizer.from_pretrained(adapter.base)
        base = AutoModelForSequenceClassification.from_pretrained(
            adapter.base, num_labels=2,
            quantization_config=BitsAndBytesConfig(load_in_8bit=True),
            device_map="auto",
        )
        model = PeftModel.from_pretrained(base, adapter.repo)
        model.eval()

        enc = tok(text, return_tensors="pt", truncation=True, max_length=256)
        with torch.no_grad():
            logits = model(**enc).logits
        probs = F.softmax(logits, dim=-1).squeeze()
        # label2id: REAL=0, FAKE=1  (matches train_*.py)
        p_real, p_fake = probs[0].item(), probs[1].item()
        return p_fake, max(p_fake, p_real)
    """
    raise NotImplementedError(
        f"Adapter {adapter.repo!r} not loaded — "
        "GPU + HF Hub adapter required (T14/T15, Kaggle)"
    )


# ── Public entry point ────────────────────────────────────────────────────────


def classify(transcript: str, lang: str = "ta") -> ClassifyResult:
    """
    Run the ensemble classifier on *transcript*.

    Args:
        transcript: Text to classify (Tamil, Tanglish, or another registered lang).
        lang:       BCP-47-style language code; must be in _ADAPTER_REGISTRY.

    Returns:
        ClassifyResult with p_fake, max_class_prob, per-class and per-adapter scores.
        Callers MUST treat max_class_prob < 0.60 as UNVERIFIED (Safety §4).

    Raises:
        ValueError:   lang not in _ADAPTER_REGISTRY.
        RuntimeError: All adapters failed (production only).
    """
    if _CLASSIFY_STUB:
        return _stub_classify(transcript, lang)

    # ── Production: run each adapter, weighted soft-vote ─────────────────────
    adapters = _get_adapters(lang)

    predictions: list[tuple[float, _Adapter]] = []
    per_model: list[dict] = []

    for adapter in adapters:
        try:
            p_fake, _ = _run_single_adapter(transcript, adapter)
            predictions.append((p_fake, adapter))
            per_model.append(
                {"name": adapter.name, "p_fake": round(p_fake, 4), "weight": adapter.weight}
            )
            logger.debug("Adapter %s: p_fake=%.4f", adapter.name, p_fake)
        except NotImplementedError:
            raise  # propagate directly in prod — don't silently skip uninstalled models
        except Exception as exc:  # noqa: BLE001
            logger.warning("Adapter %s failed (%s) — skipping", adapter.name, exc)

    if not predictions:
        raise RuntimeError(
            f"All adapters failed for lang={lang!r}; cannot classify. "
            "Check HF Hub connectivity and adapter repos."
        )

    ensemble_p_fake, max_class_prob = _weighted_soft_vote(predictions)
    p_real = 1.0 - ensemble_p_fake
    version_tag = "_".join(a.name for a in adapters)

    return ClassifyResult(
        p_fake=ensemble_p_fake,
        max_class_prob=max_class_prob,
        labels=[
            LabelScore("FAKE", ensemble_p_fake),
            LabelScore("REAL", p_real),
        ],
        per_model=per_model,
        model_version=f"ensemble_{lang}_{version_tag}",
    )
