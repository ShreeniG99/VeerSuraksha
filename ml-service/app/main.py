"""
VeerSuraksha ML service — FastAPI application.

Endpoints:
  GET  /v1/health          — liveness probe
  POST /v1/analyse         — accept audio/text, enqueue Celery job, return 202
  GET  /v1/result/{job_id} — poll job state (stub; flesh out in T10/T17)
  POST /v1/route           — offline A* routing between map nodes (T21)

Safety note: SOS bypass and restriction decisions live in the app-api layer.
This service is a pure ML pipeline; it applies no content policy itself.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Optional

import redis as _redis
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile

from app.deps import get_redis
from app.telemetry import configure_telemetry
from app.routing.astar import find_route
from app.routing.stub_map import get_stub_map
from app.schemas import (
    AnalyseResponse,
    ContentType,
    CrisisLevel,
    PipelineResult,
    ResultResponse,
    RouteRequest,
    RouteResponse,
)
from app.tasks import celery_app, process_content

# Idempotency key TTL — 24 hours
_IDEMPOTENCY_TTL = 86_400

app = FastAPI(title="VeerSuraksha ML Service", version="0.1.0")
configure_telemetry(app)   # no-op unless APPLICATIONINSIGHTS_CONNECTION_STRING is set


# ── Root + Health ─────────────────────────────────────────────────────────────


@app.get("/")
def root() -> dict:
    return {
        "service": "VeerSuraksha ml-service",
        "version": "0.1.0",
        "endpoints": ["/v1/health", "/v1/analyse", "/v1/result/{job_id}", "/v1/route"],
        "docs": "/docs",
    }


@app.get("/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# ── Analyse ───────────────────────────────────────────────────────────────────


@app.post("/v1/analyse", status_code=202, response_model=AnalyseResponse)
async def analyse(
    content_type: Annotated[ContentType, Form(description="AUDIO or TEXT")],
    lang: Annotated[str, Form(description="BCP-47 language tag, e.g. 'ta'")] = "ta",
    crisis_level: Annotated[CrisisLevel, Form()] = CrisisLevel.SOFT,
    text: Annotated[Optional[str], Form(description="Required when content_type=TEXT")] = None,
    file: Annotated[
        Optional[UploadFile], File(description="Audio file; required when content_type=AUDIO")
    ] = None,
    idempotency_key: Annotated[
        Optional[str], Header(alias="Idempotency-Key")
    ] = None,
    redis_client: _redis.Redis = Depends(get_redis),
) -> AnalyseResponse:
    """
    Accept a piece of content for analysis.

    - Audio: POST multipart/form-data with content_type=AUDIO + file=<upload>.
    - Text:  POST multipart/form-data with content_type=TEXT + text=<string>.

    The `Idempotency-Key` header is required.  Re-sending the same key within
    24 hours returns the original job_id without enqueuing a second job.

    Idempotency is enforced atomically via Redis SET NX, so concurrent requests
    carrying the same key cannot both enqueue a job.
    """
    # ── Idempotency-Key required ──────────────────────────────────────────────
    if not idempotency_key or not idempotency_key.strip():
        raise HTTPException(status_code=400, detail="Idempotency-Key header is required")

    redis_key = f"idempotency:analyse:{idempotency_key}"

    # ── Fast path: replay (most replays hit this branch) ─────────────────────
    existing_job_id: str | None = redis_client.get(redis_key)  # type: ignore[assignment]
    if existing_job_id:
        return AnalyseResponse(job_id=existing_job_id, status="QUEUED", idempotent=True)

    # ── Validate content (before consuming a Redis slot) ─────────────────────
    if content_type == ContentType.AUDIO:
        if file is None:
            raise HTTPException(
                status_code=400, detail="file is required when content_type=AUDIO"
            )
        # UploadFile.filename is Optional[str]; guard against unnamed uploads
        if not file.filename:
            raise HTTPException(
                status_code=400,
                detail="Audio file must include a filename in Content-Disposition",
            )

    if content_type == ContentType.TEXT:
        if not text or not text.strip():
            raise HTTPException(
                status_code=400,
                detail="text is required and must not be empty when content_type=TEXT",
            )

    # ── Atomic reservation via SET NX ─────────────────────────────────────────
    # Pre-generate a job ID so it can be stored atomically before enqueuing.
    # This prevents two concurrent first-time requests with the same key from
    # both enqueuing a job (GET→enqueue→SET is not atomic; SET NX is).
    job_id = str(uuid.uuid4())
    reserved: bool = bool(
        redis_client.set(redis_key, job_id, ex=_IDEMPOTENCY_TTL, nx=True)
    )

    if not reserved:
        # We lost a concurrent race — return whatever the winner stored.
        winner_job_id: str | None = redis_client.get(redis_key)  # type: ignore[assignment]
        if winner_job_id:
            return AnalyseResponse(job_id=winner_job_id, status="QUEUED", idempotent=True)
        # Extremely unlikely: key expired in the ~1 µs between SET fail and GET.
        raise HTTPException(status_code=503, detail="Transient conflict; please retry")

    # ── Enqueue Celery task ───────────────────────────────────────────────────
    # Audio bytes are not passed through Redis — in production they would be
    # uploaded to Azure Blob Storage first and the blob URL passed as audio_ref.
    # T10/T12 will wire the actual file hand-off; for the skeleton we pass the
    # original filename as a placeholder reference.
    audio_ref: str | None = file.filename if file is not None else None

    process_content.apply_async(
        kwargs={
            "content_type": content_type.value,
            "lang": lang,
            "crisis_level": crisis_level.value,
            "text": text,
            "audio_ref": audio_ref,
        },
        task_id=job_id,
    )

    return AnalyseResponse(job_id=job_id, status="QUEUED", idempotent=False)


# ── Result polling ────────────────────────────────────────────────────────────


@app.get("/v1/result/{job_id}", response_model=ResultResponse)
def get_result(job_id: str) -> ResultResponse:
    """
    Poll the status of a previously submitted job.
    Full response schema (risk, SHAP tokens, matched rumour) is wired in T17.
    """
    async_result = celery_app.AsyncResult(job_id)
    status = async_result.status  # PENDING | STARTED | SUCCESS | FAILURE | ...

    pipeline_result: PipelineResult | None = None
    error_detail: str | None = None

    if async_result.ready():
        try:
            raw = async_result.result
            # On SUCCESS: raw is the dict returned by process_content.
            # On FAILURE: Celery re-raises the stored exception when .result is accessed.
            if isinstance(raw, dict):
                pipeline_result = PipelineResult(**raw)
            else:
                # Should not happen with json serialiser, but guard defensively.
                error_detail = f"Unexpected result type: {type(raw).__name__}"
        except Exception as exc:  # noqa: BLE001
            error_detail = f"{type(exc).__name__}: {exc}"

    return ResultResponse(
        job_id=job_id,
        status=status,
        result=pipeline_result,
        error=error_detail,
    )


# ── Route planning ────────────────────────────────────────────────────────────


@app.post("/v1/route", response_model=RouteResponse)
def route(request: RouteRequest) -> RouteResponse:
    """
    Find the shortest offline route between two map nodes using A*.

    Heuristic: haversine (great-circle distance) — admissible + consistent.
    Graph: stub Chennai area map (T21); production would load from OSM extract.

    Args:
        start_node: Source node ID (e.g. "CHN_CTR").
        goal_node:  Destination node ID (e.g. "TAMBARAM").

    Returns 404 if either node is unknown or no path exists.
    """
    graph = get_stub_map()

    if request.start_node not in graph.nodes:
        raise HTTPException(
            status_code=404,
            detail=f"Unknown node: {request.start_node!r}. "
                   f"Known nodes: {sorted(graph.nodes)}",
        )
    if request.goal_node not in graph.nodes:
        raise HTTPException(
            status_code=404,
            detail=f"Unknown node: {request.goal_node!r}. "
                   f"Known nodes: {sorted(graph.nodes)}",
        )

    result = find_route(graph, request.start_node, request.goal_node)
    if result is None:
        raise HTTPException(
            status_code=404,
            detail=f"No route found from {request.start_node!r} to {request.goal_node!r}",
        )

    return RouteResponse(
        start_node=request.start_node,
        goal_node=request.goal_node,
        waypoints=[
            {"node_id": w.node_id, "lat": w.lat, "lon": w.lon, "label": w.label}
            for w in result.waypoints
        ],
        total_distance_km=result.total_distance_km,
        nodes_expanded=result.nodes_expanded,
    )
