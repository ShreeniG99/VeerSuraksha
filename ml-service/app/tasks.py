"""
Celery application + task definitions.

process_content pipeline order:
    [0] Bloom-filter dedup  — T11; returns cached result on probable duplicate
    [1] ASR                 — T12; stub until IndicConformer is wired
    [2] classify            — T14/T15/T16; stub until ensemble is trained
    [3] score               — CLAUDE.md formula (velocity=0 until T17)
    [4] explain             — T17; SHAP stub until ensemble is ready

The variable is named `celery_app` to avoid shadowing FastAPI's `app`
when both modules are imported in the same process.

Worker start command (see docker-compose.yml):
    celery -A app.tasks:celery_app worker --loglevel=info
"""

from __future__ import annotations

import logging
import os

from celery import Celery

from app.telemetry import configure_celery_telemetry

logger = logging.getLogger(__name__)

broker_url = os.environ.get("CELERY_BROKER_URL", "redis://localhost:6379/0")

celery_app = Celery("veersuraksha", broker=broker_url, backend=broker_url)
configure_celery_telemetry()   # no-op unless APPLICATIONINSIGHTS_CONNECTION_STRING is set

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_track_started=True,
    # Retry policy — max 3 attempts, exponential back-off (2s, 4s, 8s)
    task_max_retries=3,
    task_default_retry_delay=2,
)


@celery_app.task(
    name="process_content",
    bind=True,
    max_retries=3,
    default_retry_delay=2,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_jitter=True,
)
def process_content(
    self,  # noqa: ANN001  (Celery task instance)
    content_type: str,
    lang: str,
    crisis_level: str,
    text: str | None = None,
    audio_ref: str | None = None,
) -> dict:
    """
    Full pipeline: dedup → ASR → classify → score → explain.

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
    from app.deps import get_worker_redis
    from app.pipeline.asr import transcribe
    from app.pipeline.classify import classify
    from app.pipeline.dedup import (
        cache_result,
        content_hash,
        get_cached_result,
        is_probable_duplicate,
        mark_seen,
    )
    from app.pipeline.explain import explain
    from app.pipeline.rumour import match_rumour
    from app.pipeline.score import score
    from app.pipeline.velocity import get_velocity, record_submission

    # ── Step 0: Bloom-filter dedup ────────────────────────────────────────────
    # The dedup key is the canonical string identity of the content:
    #   TEXT  → the text itself
    #   AUDIO → the blob reference (URL/path as proxy; T12 may upgrade to byte-hash)
    dedup_key: str | None = text if content_type == "TEXT" else audio_ref

    if dedup_key:
        redis_client = get_worker_redis()
        content_hex = content_hash(dedup_key)   # SHA-256 hex; reused for velocity + rumour

        if is_probable_duplicate(redis_client, dedup_key):
            cached = get_cached_result(redis_client, dedup_key)
            if cached is not None:
                # True positive: identical content seen before — return cached result
                logger.info(
                    "dedup hit for task %s — returning cached result", self.request.id
                )
                return cached
            # False positive (1% chance): Bloom said "seen" but no cache entry.
            # Fall through to run the full pipeline.
            logger.debug(
                "Bloom false-positive for task %s — running full pipeline",
                self.request.id,
            )
    else:
        redis_client = None   # no key → skip dedup, velocity, rumour
        content_hex  = None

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
    # Velocity: O(log n) ZCOUNT over the past hour's submissions for this hash
    velocity = (
        get_velocity(redis_client, content_hex)
        if redis_client and content_hex
        else 0.0
    )
    score_result = score(
        classify_result=classify_result,
        crisis_level=crisis_level,
        velocity=velocity,
    )

    # ── Step 4: Explain ───────────────────────────────────────────────────────
    shap_tokens = explain(
        transcript=transcript,
        classify_result=classify_result,
    )

    result: dict = {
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
        "matched_rumour_id": (
            match_rumour(redis_client, content_hex)
            if redis_client and content_hex
            else None
        ),
    }

    # ── Store result in Bloom + cache + velocity ──────────────────────────────
    if dedup_key and redis_client is not None and content_hex is not None:
        mark_seen(redis_client, dedup_key)
        cache_result(redis_client, dedup_key, result)
        record_submission(redis_client, content_hex)   # AFTER scoring so velocity
                                                       # reflects previous submissions

    return result
