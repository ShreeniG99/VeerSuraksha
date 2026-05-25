"""
Pydantic schemas for the VeerSuraksha ML service API.
All public endpoints use these models for request validation and response serialisation.
"""

from __future__ import annotations

from enum import Enum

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
    status: str = Field("QUEUED", description="Current job status")
    idempotent: bool = Field(
        False,
        description="True when the Idempotency-Key was already seen — existing job_id returned",
    )


class ResultResponse(BaseModel):
    """Polling response from /v1/result/{job_id} (flesh out in T10/T17)."""

    job_id: str
    status: str  # PENDING | SUCCESS | FAILURE
    result: dict | None = None
