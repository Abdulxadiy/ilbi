"""A message queue that is down costs a request seconds, never the worker (audit SEC-23)."""
import socket
import time
from unittest.mock import patch

import pytest
from celery import Celery
from django.conf import settings
from django.core.cache import cache
from kombu.exceptions import OperationalError
from rest_framework.test import APIClient

from apps.tenants.models import Tenant
from tests.factories import low_stock_goods

DAILY_REPORT_URL = "/api/v1/tenants/current/send-report-now/"
LOW_STOCK_REPORT_URL = "/api/v1/tenants/current/send-low-stock-report-now/"
GROUP = "-1001234567890"


def closed_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_enqueueing_fails_within_seconds_when_redis_is_down(monkeypatch):
    """As shipped, minus the address: both the broker and the result store refuse connections."""
    down = f"redis://127.0.0.1:{closed_port()}/1"
    # Celery prefers these variables over any configured address.
    monkeypatch.setenv("CELERY_BROKER_URL", down)
    monkeypatch.setenv("CELERY_RESULT_BACKEND", down)
    app = Celery("queue-probe")
    app.config_from_object("django.conf:settings", namespace="CELERY")
    app.conf.update(task_always_eager=False)
    assert app.conf.broker_url == app.conf.result_backend == down

    @app.task(name="queue_probe.notify")
    def notify(chat_id, text):
        """Stands in for any task of the project: it takes its options from the same settings."""

    started = time.monotonic()
    with pytest.raises(OperationalError):
        notify.delay("-100", "x")

    assert time.monotonic() - started < 5


def test_a_frozen_broker_cannot_hold_a_request_for_ever():
    """A broker that accepts the connection and never answers is cut off by these limits."""
    options = settings.CELERY_BROKER_TRANSPORT_OPTIONS

    assert 0 < options["socket_connect_timeout"] <= 5
    assert 0 < options["socket_timeout"] <= 15
    # The worker waits for work with one-second blocking reads; the limit must stay above that.
    assert options["socket_timeout"] > 1
    assert 0 < settings.CELERY_BROKER_CONNECTION_TIMEOUT <= 5
    assert settings.CELERY_TASK_IGNORE_RESULT is True


@pytest.mark.django_db
@pytest.mark.parametrize("url", [DAILY_REPORT_URL, LOW_STOCK_REPORT_URL])
def test_send_now_answers_503_when_the_queue_is_unavailable(url, owner, tenant):
    cache.clear()
    Tenant.objects.filter(pk=tenant.pk).update(
        telegram_group_id=GROUP, daily_report_target=Tenant.TARGET_GROUP, low_stock_report_target=Tenant.TARGET_GROUP,
    )
    low_stock_goods(tenant)  # the low-stock report goes out only when something is low
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(user=owner)

    with patch(
        "apps.sales.tasks.send_async_telegram_message_task.delay", side_effect=OperationalError("connection refused"),
    ) as enqueue:
        response = client.post(url, HTTP_X_TENANT_ID=str(tenant.id))

    assert enqueue.called
    assert response.status_code == 503, response.content
    assert response.json()["success"] is False
    assert "qayta urinib" in response.json()["detail"]
    assert "connection refused" not in response.content.decode()
    cache.clear()
