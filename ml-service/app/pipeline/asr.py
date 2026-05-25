"""
ASR stage — speech-to-text.

STUB for T10: returns a hard-coded transcript so the pipeline can be tested
end-to-end before GPU resources are available.

T12 replaces this stub with:
  - Primary:  ai4bharat/indic-conformer-600m-multilingual (IndicConformer)
  - Fallback: vasista22/whisper-tamil-medium

The public contract (AsrResult dataclass) is the interface; callers must not
depend on the stub implementation below.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass
class AsrResult:
    transcript: str
    confidence: float  # 0..1; model confidence / WER-derived proxy
    model_used: str    # "indic_conformer" | "whisper_fallback" | "stub"


def transcribe(audio_ref: str | None, lang: str = "ta") -> AsrResult:
    """
    Transcribe the audio identified by *audio_ref*.

    Args:
        audio_ref: Azure Blob URL or local path to the audio file.
                   None is only expected for TEXT content (caller skips this step).
        lang:      BCP-47 language code, e.g. "ta" for Tamil.

    Returns:
        AsrResult with transcript, confidence, and the model name that ran.

    STUB: ignores audio_ref and returns a canned transcript.
    T12 will resolve audio_ref from Azure Blob and run IndicConformer.
    """
    # TODO T12: load IndicConformer, run inference, fall back to Whisper on failure.
    return AsrResult(
        transcript="[STUB] இது ஒரு சோதனை குரல் குறிப்பு.",  # "This is a test voice note."
        confidence=0.95,
        model_used="stub",
    )
