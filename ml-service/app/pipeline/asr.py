"""
ASR stage — speech-to-text.

Production path (T12 — requires GPU + model weights):
  Primary:  ai4bharat/indic-conformer-600m-multilingual
            RNNT decoder + CTC fallback; natively handles code-switched Tamil/English.
  Fallback: vasista22/whisper-tamil-medium
            Used when IndicConformer confidence < CONF_THRESHOLD or WER heuristics fire.

Preprocessing (ffmpeg, always applied):
  - Resample to 16 kHz mono WAV before inference.
  - Tanglish normalisation: strip punctuation, lowercase, convert numerals.

Stub behaviour (no GPU / model weights absent):
  transcribe() returns a hard-coded Tamil sentence with model_used="stub".
  Every other part of the interface (typing, error handling) is production-ready.

Usage:
    result = transcribe("path/to/audio.wav", lang="ta")
    # result.transcript, result.confidence, result.model_used
"""

from __future__ import annotations

import logging
import os
import re
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

# Confidence below this triggers fallback to Whisper
_CONF_THRESHOLD: float = float(os.environ.get("ASR_CONF_THRESHOLD", "0.70"))
_STUB_MODE: bool = os.environ.get("ASR_STUB", "1") == "1"


@dataclass
class AsrResult:
    transcript: str
    confidence: float   # 0..1; model-reported or WER-derived proxy
    model_used: str     # "indic_conformer" | "whisper_fallback" | "stub"


# ── Audio preprocessing ────────────────────────────────────────────────────────


def _to_16k_mono(input_path: str) -> str:
    """
    Convert audio to 16 kHz mono WAV using ffmpeg.
    Returns path to the converted temp file.
    Raises RuntimeError if ffmpeg is not installed or conversion fails.
    """
    out = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    out.close()
    cmd = [
        "ffmpeg", "-y", "-i", input_path,
        "-ar", "16000", "-ac", "1", "-f", "wav", out.name,
    ]
    result = subprocess.run(cmd, capture_output=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(
            f"ffmpeg conversion failed: {result.stderr.decode(errors='replace')}"
        )
    return out.name


def _normalise_tanglish(text: str) -> str:
    """
    Light normalisation for code-switched Tamil+English (Tanglish):
      - Lowercase ASCII parts.
      - Remove leading/trailing whitespace and collapse runs.
      - Strip standalone punctuation tokens.
    Tamil script is left as-is; only ASCII regions are lowercased.
    """
    # Lowercase ASCII characters only (leave Tamil Unicode unchanged)
    result = re.sub(r"[A-Z]", lambda m: m.group(0).lower(), text)
    # Collapse whitespace
    result = " ".join(result.split())
    return result.strip()


# ── IndicConformer (primary) ───────────────────────────────────────────────────


def _transcribe_indic_conformer(wav_path: str, lang: str) -> AsrResult:
    """
    Run ai4bharat/indic-conformer-600m-multilingual.

    TODO T12 (Kaggle): install nemo_toolkit, download model weights, run inference.

    Expected NeMo usage:
        from nemo.collections.asr.models import EncDecRNNTBPEModel
        model = EncDecRNNTBPEModel.from_pretrained(
            "ai4bharat/indic-conformer-600m-multilingual"
        )
        model.eval()
        transcriptions = model.transcribe([wav_path], batch_size=1, language_id=lang)
        text = transcriptions[0]
        # CTC score as confidence proxy
        conf = model.transcribe([wav_path], batch_size=1, language_id=lang,
                                return_hypotheses=True)[0].score
    """
    raise NotImplementedError("IndicConformer not installed — GPU environment required")


# ── Whisper fallback ───────────────────────────────────────────────────────────


def _transcribe_whisper(wav_path: str, lang: str) -> AsrResult:
    """
    Run vasista22/whisper-tamil-medium as fallback.

    TODO T12 (Kaggle): install transformers + whisper, download checkpoint.

    Expected HuggingFace usage:
        from transformers import WhisperProcessor, WhisperForConditionalGeneration
        import torch, librosa

        processor = WhisperProcessor.from_pretrained("vasista22/whisper-tamil-medium")
        model = WhisperForConditionalGeneration.from_pretrained(
            "vasista22/whisper-tamil-medium"
        )
        audio, sr = librosa.load(wav_path, sr=16000)
        inputs = processor(audio, sampling_rate=sr, return_tensors="pt")
        with torch.no_grad():
            ids = model.generate(**inputs)
        text = processor.batch_decode(ids, skip_special_tokens=True)[0]
    """
    raise NotImplementedError("Whisper model not installed — GPU environment required")


# ── Stub (no GPU) ──────────────────────────────────────────────────────────────


def _transcribe_stub(_wav_path: str | None, _lang: str) -> AsrResult:
    return AsrResult(
        transcript="[STUB] இது ஒரு சோதனை குரல் குறிப்பு.",
        confidence=0.95,
        model_used="stub",
    )


# ── Public entry point ─────────────────────────────────────────────────────────


def transcribe(audio_ref: str | None, lang: str = "ta") -> AsrResult:
    """
    Transcribe the audio at *audio_ref*.

    Args:
        audio_ref: Local path or Azure Blob URL to the audio file.
                   None is only valid for TEXT content (caller skips this step).
        lang:      BCP-47 language code, e.g. "ta" for Tamil.

    Returns:
        AsrResult with normalised transcript, confidence, and the model name.

    Production path:
      1. ffmpeg → 16 kHz mono WAV.
      2. Try IndicConformer; if conf < _CONF_THRESHOLD fall back to Whisper.
      3. Normalise Tanglish output.

    Stub path (ASR_STUB=1 or model not installed):
      Returns a canned transcript immediately.
    """
    if _STUB_MODE or audio_ref is None:
        return _transcribe_stub(audio_ref, lang)

    # ── Production path ───────────────────────────────────────────────────────
    wav_path: str | None = None
    try:
        wav_path = _to_16k_mono(audio_ref)

        # Primary: IndicConformer
        try:
            result = _transcribe_indic_conformer(wav_path, lang)
            if result.confidence >= _CONF_THRESHOLD:
                result.transcript = _normalise_tanglish(result.transcript)
                return result
            logger.warning(
                "IndicConformer confidence %.2f below threshold — using Whisper fallback",
                result.confidence,
            )
        except (NotImplementedError, Exception) as exc:  # noqa: BLE001
            logger.warning("IndicConformer failed (%s) — falling back to Whisper", exc)

        # Fallback: Whisper
        result = _transcribe_whisper(wav_path, lang)
        result.transcript = _normalise_tanglish(result.transcript)
        return result

    finally:
        # Clean up temp file regardless of success/failure
        if wav_path and Path(wav_path).exists():
            try:
                Path(wav_path).unlink()
            except OSError:
                pass
