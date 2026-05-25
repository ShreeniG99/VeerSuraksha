"""
T9 — /v1/analyse endpoint tests.

Isolation strategy:
- Redis:  override get_redis dependency with a MagicMock.
- Celery: patch process_content.apply_async so no broker connection is attempted.

All tests exercise the real FastAPI routing + validation logic.

Idempotency is enforced via:
  1. GET redis_key  → if exists return stored job_id (fast replay path)
  2. SET NX redis_key job_id TTL → atomic reservation (new-request path)
"""

from __future__ import annotations

from io import BytesIO
from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from app.deps import get_redis
from app.main import app
from app.tasks import process_content

_STORED_JOB_ID = "stored-celery-job-id-0001"
_IDEMPOTENCY_KEY = "test-key-abc123"


# ── Fixtures ──────────────────────────────────────────────────────────────────


def _make_redis_mock(get_return: str | None = None, set_return: bool = True) -> MagicMock:
    """Build a Redis mock with configurable GET / SET responses."""
    mock = MagicMock()
    mock.get.return_value = get_return
    # redis-py returns the job_id string on SET NX success, None on collision
    mock.set.return_value = _STORED_JOB_ID if set_return else None
    return mock


@pytest.fixture()
def client_new_key():
    """
    TestClient for a first-time request (no existing Redis key).
    Redis.get → None, Redis.set (SET NX) → truthy (success).
    process_content.apply_async is patched to be a no-op.
    """
    redis_mock = _make_redis_mock(get_return=None, set_return=True)
    app.dependency_overrides[get_redis] = lambda: redis_mock

    with patch.object(process_content, "apply_async") as mock_apply:
        mock_apply.return_value = MagicMock()  # return value not used for job_id
        yield TestClient(app), redis_mock, mock_apply

    app.dependency_overrides.pop(get_redis, None)


# ── Test 1 — health (sanity) ──────────────────────────────────────────────────


def test_health() -> None:
    tc = TestClient(app)
    resp = tc.get("/v1/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


# ── Test 2 — TEXT submission returns 202 with job_id ─────────────────────────


def test_analyse_text_new_key(client_new_key) -> None:
    tc, redis_mock, apply_mock = client_new_key

    resp = tc.post(
        "/v1/analyse",
        data={
            "content_type": "TEXT",
            "lang": "ta",
            "crisis_level": "MODERATE",
            "text": "அவசரநிலை செய்தி",
        },
        headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
    )

    assert resp.status_code == 202
    body = resp.json()
    assert isinstance(body["job_id"], str) and body["job_id"]
    assert body["status"] == "QUEUED"
    assert body["idempotent"] is False

    # Celery was enqueued exactly once via apply_async
    apply_mock.assert_called_once()
    call_kwargs = apply_mock.call_args
    assert call_kwargs.kwargs["kwargs"]["content_type"] == "TEXT"
    assert call_kwargs.kwargs["kwargs"]["lang"] == "ta"
    assert call_kwargs.kwargs["task_id"] == body["job_id"]

    # Redis SET NX was called with the generated job_id and correct TTL
    redis_mock.set.assert_called_once_with(
        f"idempotency:analyse:{_IDEMPOTENCY_KEY}",
        body["job_id"],
        ex=86_400,
        nx=True,
    )


# ── Test 3 — AUDIO submission returns 202 with job_id ────────────────────────


def test_analyse_audio_new_key(client_new_key) -> None:
    tc, redis_mock, apply_mock = client_new_key

    fake_audio = BytesIO(b"RIFF....fake-wav-bytes")

    resp = tc.post(
        "/v1/analyse",
        data={"content_type": "AUDIO", "lang": "ta", "crisis_level": "FULL"},
        files={"file": ("clip.wav", fake_audio, "audio/wav")},
        headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
    )

    assert resp.status_code == 202
    body = resp.json()
    assert isinstance(body["job_id"], str) and body["job_id"]
    assert body["idempotent"] is False
    apply_mock.assert_called_once()

    # audio_ref should be the original filename
    call_kwargs = apply_mock.call_args.kwargs["kwargs"]
    assert call_kwargs["audio_ref"] == "clip.wav"


# ── Test 4 — Idempotent replay returns same job_id without re-enqueuing ───────


def test_analyse_idempotent_replay() -> None:
    """Second POST with the same Idempotency-Key returns the stored job_id (fast path via GET)."""
    redis_mock = _make_redis_mock(get_return=_STORED_JOB_ID)
    app.dependency_overrides[get_redis] = lambda: redis_mock

    with patch.object(process_content, "apply_async") as apply_mock:
        tc = TestClient(app)
        resp = tc.post(
            "/v1/analyse",
            data={"content_type": "TEXT", "text": "test", "lang": "ta", "crisis_level": "SOFT"},
            headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
        )

    app.dependency_overrides.pop(get_redis, None)

    assert resp.status_code == 202
    body = resp.json()
    assert body["job_id"] == _STORED_JOB_ID
    assert body["idempotent"] is True

    # Celery must NOT have been called (fast path short-circuits before SET NX)
    apply_mock.assert_not_called()
    # Redis SET must NOT have been called
    redis_mock.set.assert_not_called()


# ── Test 5 — Missing Idempotency-Key header → 400 ────────────────────────────


def test_analyse_missing_idempotency_key(client_new_key) -> None:
    tc, _redis, _apply = client_new_key

    resp = tc.post(
        "/v1/analyse",
        data={"content_type": "TEXT", "text": "test", "lang": "ta", "crisis_level": "SOFT"},
        # No Idempotency-Key header
    )

    assert resp.status_code == 400
    assert "Idempotency-Key" in resp.json()["detail"]


# ── Test 6 — AUDIO without file → 400 ────────────────────────────────────────


def test_analyse_audio_missing_file(client_new_key) -> None:
    tc, _redis, _apply = client_new_key

    resp = tc.post(
        "/v1/analyse",
        data={"content_type": "AUDIO", "lang": "ta", "crisis_level": "SOFT"},
        headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
    )

    assert resp.status_code == 400
    assert "file" in resp.json()["detail"].lower()


# ── Test 7 — TEXT without text field → 400 ───────────────────────────────────


def test_analyse_text_missing_text(client_new_key) -> None:
    tc, _redis, _apply = client_new_key

    resp = tc.post(
        "/v1/analyse",
        data={"content_type": "TEXT", "lang": "ta", "crisis_level": "SOFT"},
        # no text field
        headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
    )

    assert resp.status_code == 400
    assert "text" in resp.json()["detail"].lower()


# ── Test 8 — Whitespace-only text → 400 ──────────────────────────────────────


def test_analyse_text_whitespace_only(client_new_key) -> None:
    """Whitespace-only text must not pass validation (would poison the idempotency slot)."""
    tc, _redis, _apply = client_new_key

    resp = tc.post(
        "/v1/analyse",
        data={"content_type": "TEXT", "text": "   ", "lang": "ta", "crisis_level": "SOFT"},
        headers={"Idempotency-Key": _IDEMPOTENCY_KEY},
    )

    assert resp.status_code == 400
    assert "text" in resp.json()["detail"].lower()


# Note: the `not file.filename` guard in main.py covers uploads with an empty
# Content-Disposition filename attribute (Starlette sets filename="" in that case).
# httpx/TestClient always injects a filename when given a bytes tuple, so the
# guard is tested at the code level but cannot be triggered via TestClient.
# The guard remains in place for real-world clients that omit the filename.
