"""
Celery application + task definitions.

process_content is the single entry-point for the async pipeline:
    ASR → classify → score → explain

Each stage is a stub for now; T12–T17 fill the real implementations.
The variable is named `celery_app` to avoid shadowing FastAPI's `app`
when both modules are imported in the same process.

Worker start command (see docker-compose.yml):
    celery -A app.tasks:celery_app worker --loglevel=info
"""

from __future__ import annotations

import os

from celery import Celery

broker_url = os.environ.get("CELERY_BROKER_URL", "redis://localhost:6379/0")

celery_app = Celery("veersuraksha", broker=broker_url, backend=broker_url)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
)


@celery_app.task(name="process_content", bind=True)
def process_content(
    self,  # noqa: ANN001  (Celery task instance)
    content_type: str,
    lang: str,
    crisis_level: str,
    text: str | None = None,
    audio_ref: str | None = None,
) -> dict:
    """
    Full pipeline: ASR → classify → score → explain.

    Stage implementations are stubs until T12–T17; the data contract (return
    dict shape) is final and consumed by /v1/result and the dashboard (T18/T19).

    Args:
        content_type: "AUDIO" | "TEXT"
        lang:         BCP-47 language code, e.g. "ta"
        crisis_level: "SOFT" | "MODERATE" | "FULL"
        text:         Input text (TEXT content type only)
        audio_ref:    Azure Blob URL or local path (AUDIO content type only)

    Returns:
        Pipeline result dict — see PipelineResult schema in schemas.py.
    """
    # pylint: disable=import-outside-toplevel
    from app.pipeline.asr import transcribe
    from app.pipeline.classify import classify
    from app.pipeline.explain import explain
    from app.pipeline.score import score

    # ── Step 1: ASR ───────────────────────────────────────────────────────────
    if content_type == "AUDIO":
        asr_result = transcribe(audio_ref=audio_ref, lang=lang)
        transcript = asr_result.transcript
        asr_confidence = asr_result.confidence
        asr_model = asr_result.model_used
    else:
        # TEXT content: skip ASR
        transcript = text or ""
        asr_confidence = 1.0
        asr_model = "none"

    # ── Step 2: Classify ──────────────────────────────────────────────────────
    classify_result = classify(transcript=transcript, lang=lang)

    # ── Step 3: Score ─────────────────────────────────────────────────────────
    # velocity=0.0 until T17 wires the Redis sliding-window counter
    score_result = score(
        classify_result=classify_result,
        crisis_level=crisis_level,
        velocity=0.0,
    )

    # ── Step 4: Explain ───────────────────────────────────────────────────────
    shap_tokens = explain(
        transcript=transcript,
        classify_result=classify_result,
    )

    return {
        "transcript": transcript,
        "lang": lang,
        "asr_confidence": asr_confidence,
        "asr_model": asr_model,
        "p_fake": score_result.p_fake,
        "max_class_prob": score_result.max_class_prob,
        "risk": score_result.risk,
        "action": score_result.action,
        "crisis_level": crisis_level,
        "labels": [
            {"label": ls.label, "prob": ls.prob}
            for ls in classify_result.labels
        ],
        "shap_tokens": [
            {"token": st.token, "importance": st.importance}
            for st in shap_tokens
        ],
        "matched_rumour_id": None,  # T17: Bloom-filter dedup reference
    }
