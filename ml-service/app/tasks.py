"""
Celery application + task definitions.

process_content is the single entry-point for the async pipeline:
    ASR → classify → score (T10 wires the chain; T12–T17 fill the stages)

The variable is named `celery_app` to avoid shadowing FastAPI's `app`
when both modules are imported in the same process.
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
    Pipeline stub — ASR → classify → score.
    Stages are filled in T10 (Celery chain) through T17 (SHAP + velocity).

    Returns a minimal dict so /v1/result always has something to return.
    """
    # NOTE: do NOT put a "status" key here — job state must be read from the
    # Celery task status, not from the result dict.  T10–T17 will populate real
    # pipeline output (transcript, risk score, SHAP tokens) in this dict.
    return {
        "content_type": content_type,
        "lang": lang,
        "crisis_level": crisis_level,
    }
