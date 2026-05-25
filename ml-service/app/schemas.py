"""
Pydantic schemas for the VeerSuraksha ML service API.
All public endpoints use these models for request validation and response serialisation.
"""

from __future__ import annotations

from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


class ContentType(str, Enum):
    AUDIO = "AUDIO"
    TEXT = "TEXT"


class CrisisLevel(str, Enum):
    SOFT = "SOFT"
    MODERATE = "MODERATE"
    FULL = "FULL"


class AnalyseResponse(BaseModel):
    """202 response returned when a content item is accepted for analysis."""

    job_id: str = Field(..., description="Celery task ID; poll /v1/result/{job_id}")
    status: str = Field("QUEUED", description="Static submission status")
    idempotent: bool = Field(
        False,
        description="True when the Idempotency-Key was already seen — existing job_id returned",
    )


# ── Pipeline result sub-schemas ───────────────────────────────────────────────


class LabelScore(BaseModel):
    label: str   # "FAKE" | "REAL"
    prob: float  # 0..1


class ShapToken(BaseModel):
    token: str
    importance: float  # signed; positive → FAKE, negative → REAL


class PipelineResult(BaseModel):
    """
    Full output of the ASR→classify→score→explain pipeline.
    Populated when Celery task status is SUCCESS.
    """

    transcript: str
    lang: str
    asr_confidence: float
    asr_model: str

    p_fake: float = Field(..., description="P(fake) from ensemble soft-vote")
    max_class_prob: float = Field(..., description="Highest single-class probability")
    risk: float = Field(..., ge=0.0, le=1.0, description="Clamped risk score")
    action: str = Field(
        ...,
        description="LOG | FLAG | SOFT_BLOCK | HARD_BLOCK | UNVERIFIED",
    )
    crisis_level: str

    labels: list[LabelScore] = Field(default_factory=list)
    shap_tokens: list[ShapToken] = Field(default_factory=list)
    matched_rumour_id: Optional[str] = Field(
        None, description="Dedup reference to known rumour; None until T17"
    )


class ResultResponse(BaseModel):
    """Polling response from /v1/result/{job_id}."""

    job_id: str
    status: str = Field(..., description="PENDING | STARTED | SUCCESS | FAILURE")
    result: Optional[PipelineResult] = Field(
        None, description="Populated when status=SUCCESS"
    )
    error: Optional[str] = Field(
        None, description="Error detail when status=FAILURE"
    )


# ── Routing schemas ───────────────────────────────────────────────────────────


class RouteRequest(BaseModel):
    """Request body for POST /v1/route."""

    start_node: str = Field(..., description="Source node ID (see stub_map.py)")
    goal_node:  str = Field(..., description="Destination node ID")


class RouteResponse(BaseModel):
    """Response from POST /v1/route."""

    start_node:        str
    goal_node:         str
    waypoints:         list[dict] = Field(
        ..., description="Ordered list of {node_id, lat, lon, label}"
    )
    total_distance_km: float = Field(..., description="Total road distance in km")
    nodes_expanded:    int   = Field(
        ..., description="Diagnostic: A* nodes popped from heap"
    )
