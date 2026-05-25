"""
T10 — /v1/result/{job_id} polling endpoint tests.

Isolation: celery_app.AsyncResult is patched so no broker connection is needed.
"""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.main import app, celery_app

_JOB_ID = "test-job-uuid-0001"

# Minimal pipeline result dict as returned by process_content
_PIPELINE_RESULT_DICT = {
    "transcript": "அவசரநிலை செய்தி",
    "lang": "ta",
    "asr_confidence": 0.95,
    "asr_model": "stub",
    "p_fake": 0.72,
    "max_class_prob": 0.85,
    "risk": 0.72,
    "action": "SOFT_BLOCK",
    "crisis_level": "MODERATE",
    "labels": [
        {"label": "FAKE", "prob": 0.72},
        {"label": "REAL", "prob": 0.28},
    ],
    "shap_tokens": [
        {"token": "அவசரநிலை", "importance": 0.45},
        {"token": "செய்தி", "importance": 0.12},
    ],
    "matched_rumour_id": None,
}

client = TestClient(app)


def _make_async_result_mock(
    status: str = "SUCCESS",
    ready: bool = True,
    result=None,
    raises: Exception | None = None,
) -> MagicMock:
    """Build a mock AsyncResult with configurable state."""
    mock = MagicMock()
    mock.status = status
    mock.ready.return_value = ready
    if raises is not None:
        type(mock).result = property(lambda self: (_ for _ in ()).throw(raises))
    else:
        mock.result = result
    return mock


# ── Test 1 — PENDING job ──────────────────────────────────────────────────────


def test_result_pending() -> None:
    """Job not yet started → status=PENDING, result=None, error=None."""
    mock_ar = _make_async_result_mock(status="PENDING", ready=False)

    with patch.object(celery_app, "AsyncResult", return_value=mock_ar):
        resp = client.get(f"/v1/result/{_JOB_ID}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["job_id"] == _JOB_ID
    assert body["status"] == "PENDING"
    assert body["result"] is None
    assert body["error"] is None


# ── Test 2 — SUCCESS job with full pipeline result ────────────────────────────


def test_result_success() -> None:
    """Completed job → status=SUCCESS, result has transcript, risk, labels, shap_tokens."""
    mock_ar = _make_async_result_mock(
        status="SUCCESS", ready=True, result=_PIPELINE_RESULT_DICT
    )

    with patch.object(celery_app, "AsyncResult", return_value=mock_ar):
        resp = client.get(f"/v1/result/{_JOB_ID}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "SUCCESS"
    assert body["error"] is None

    result = body["result"]
    assert result["transcript"] == "அவசரநிலை செய்தி"
    assert result["lang"] == "ta"
    assert result["p_fake"] == pytest.approx(0.72)
    assert result["max_class_prob"] == pytest.approx(0.85)
    assert result["risk"] == pytest.approx(0.72)
    assert result["action"] == "SOFT_BLOCK"
    assert result["crisis_level"] == "MODERATE"
    assert len(result["labels"]) == 2
    assert result["labels"][0]["label"] == "FAKE"
    assert len(result["shap_tokens"]) == 2
    assert result["matched_rumour_id"] is None


# ── Test 3 — FAILURE job → error populated, result=None ──────────────────────


def test_result_failure() -> None:
    """Failed job → status=FAILURE, error contains exception info, result=None."""
    exc = RuntimeError("ASR service unavailable")
    mock_ar = _make_async_result_mock(status="FAILURE", ready=True, raises=exc)

    with patch.object(celery_app, "AsyncResult", return_value=mock_ar):
        resp = client.get(f"/v1/result/{_JOB_ID}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "FAILURE"
    assert body["result"] is None
    assert "RuntimeError" in body["error"]
    assert "ASR service unavailable" in body["error"]


# ── Test 4 — STARTED job (task_track_started=True) ───────────────────────────


def test_result_started() -> None:
    """Task has started but not finished → status=STARTED, result=None."""
    mock_ar = _make_async_result_mock(status="STARTED", ready=False)

    with patch.object(celery_app, "AsyncResult", return_value=mock_ar):
        resp = client.get(f"/v1/result/{_JOB_ID}")

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "STARTED"
    assert body["result"] is None


# ── Unit tests for pipeline stubs ─────────────────────────────────────────────


def test_pipeline_stubs_run_without_error() -> None:
    """Smoke-test that all pipeline stubs return valid typed results."""
    from app.pipeline.asr import transcribe
    from app.pipeline.classify import classify
    from app.pipeline.explain import explain
    from app.pipeline.score import score

    asr = transcribe(audio_ref=None, lang="ta")
    assert isinstance(asr.transcript, str) and asr.transcript
    assert 0.0 <= asr.confidence <= 1.0

    cls = classify(transcript=asr.transcript, lang="ta")
    assert 0.0 <= cls.p_fake <= 1.0
    assert 0.0 <= cls.max_class_prob <= 1.0
    assert len(cls.labels) > 0

    sc = score(classify_result=cls, crisis_level="MODERATE", velocity=0.0)
    assert 0.0 <= sc.risk <= 1.0
    assert sc.action in {"LOG", "FLAG", "SOFT_BLOCK", "HARD_BLOCK", "UNVERIFIED"}

    tokens = explain(transcript=asr.transcript, classify_result=cls)
    assert isinstance(tokens, list)


def test_score_unverified_when_low_confidence() -> None:
    """max_class_prob < 0.60 must yield UNVERIFIED regardless of p_fake."""
    from app.pipeline.classify import ClassifyResult, LabelScore
    from app.pipeline.score import score

    cls = ClassifyResult(
        p_fake=0.9,
        max_class_prob=0.55,
        labels=[LabelScore("FAKE", 0.9), LabelScore("REAL", 0.1)],
    )
    sc = score(cls, crisis_level="FULL", velocity=0.0)
    assert sc.action == "UNVERIFIED"
    assert sc.risk == pytest.approx(0.9)


def test_score_hard_block_at_boundary() -> None:
    """risk == 0.85 → HARD_BLOCK (closed upper bound, same as app-api)."""
    from app.pipeline.classify import ClassifyResult, LabelScore
    from app.pipeline.score import score

    cls = ClassifyResult(
        p_fake=0.85,
        max_class_prob=0.9,
        labels=[LabelScore("FAKE", 0.85), LabelScore("REAL", 0.15)],
    )
    sc = score(cls, crisis_level="MODERATE", velocity=0.0)
    # 0.85 * 1.0 * 1.0 = 0.85 → HARD_BLOCK
    assert sc.risk == pytest.approx(0.85)
    assert sc.action == "HARD_BLOCK"


def test_score_soft_crisis_reduces_risk() -> None:
    """SOFT crisis (severity=0.8) lowers effective risk below MODERATE."""
    from app.pipeline.classify import ClassifyResult, LabelScore
    from app.pipeline.score import score

    cls = ClassifyResult(
        p_fake=0.9,
        max_class_prob=0.95,
        labels=[LabelScore("FAKE", 0.9), LabelScore("REAL", 0.1)],
    )
    sc = score(cls, crisis_level="SOFT", velocity=0.0)
    # 0.9 * 0.8 = 0.72 → SOFT_BLOCK
    assert sc.risk == pytest.approx(0.72)
    assert sc.action == "SOFT_BLOCK"
