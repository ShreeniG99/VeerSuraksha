"""
Observability bootstrap for the VeerSuraksha ML service.

When APPLICATIONINSIGHTS_CONNECTION_STRING is set, this module configures:
  - Azure Monitor OpenTelemetry exporter (traces + metrics → App Insights)
  - FastAPI auto-instrumentation via opentelemetry-instrumentation-fastapi
  - Celery auto-instrumentation via opentelemetry-instrumentation-celery

When the env var is absent (local dev / CI), all calls are no-ops.

Usage (in main.py):
    from app.telemetry import configure_telemetry
    configure_telemetry(app)
"""

from __future__ import annotations

import logging
import os

logger = logging.getLogger(__name__)

_AI_CONN: str | None = os.environ.get("APPLICATIONINSIGHTS_CONNECTION_STRING")


def configure_telemetry(fastapi_app: object) -> None:
    """
    Attach OpenTelemetry instrumentation to the FastAPI app.
    Safe to call when the Azure Monitor SDK is not installed — degrades gracefully.
    """
    if not _AI_CONN:
        logger.info("APPLICATIONINSIGHTS_CONNECTION_STRING not set — telemetry disabled")
        return

    try:
        from azure.monitor.opentelemetry import configure_azure_monitor  # type: ignore[import]
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor  # type: ignore[import]

        configure_azure_monitor(connection_string=_AI_CONN)
        FastAPIInstrumentor.instrument_app(fastapi_app)  # type: ignore[arg-type]
        logger.info("Azure Monitor telemetry configured")

    except ImportError:
        logger.warning(
            "azure-monitor-opentelemetry not installed — "
            "install it in production: pip install azure-monitor-opentelemetry"
        )


def configure_celery_telemetry() -> None:
    """
    Attach OpenTelemetry instrumentation to Celery workers.
    Call once at worker startup (e.g. in tasks.py after celery_app is created).
    """
    if not _AI_CONN:
        return

    try:
        from opentelemetry.instrumentation.celery import CeleryInstrumentor  # type: ignore[import]

        CeleryInstrumentor().instrument()
        logger.info("Celery telemetry configured")

    except ImportError:
        logger.warning(
            "opentelemetry-instrumentation-celery not installed — "
            "install it in production: pip install opentelemetry-instrumentation-celery"
        )
