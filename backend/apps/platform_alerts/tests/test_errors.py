"""Server errors and failed background tasks reach the administrator, once per 30 minutes."""

from unittest.mock import patch

import pytest
from django.test import Client

from apps.platform_alerts import services
from apps.platform_alerts.signals import on_task_failure

from .conftest import ADMIN_CHAT, messages

pytestmark = [pytest.mark.django_db, pytest.mark.urls("apps.platform_alerts.tests.urls_boom")]


@pytest.fixture
def web():
    return Client(raise_request_exception=False)


class FakeTask:
    def __init__(self, name):
        self.name = name


def failing_traceback():
    try:
        {}["missing"]
    except KeyError as error:
        return error, error.__traceback__


class TestServerErrors:
    def test_a_500_sends_place_type_and_code_line_but_no_data(self, web, linked_admin, queued):
        response = web.post("/api/v1/sales/4521/boom/", {"password": "hunter2"})

        assert response.status_code == 500
        [(chat_id, text)] = messages(queued)
        assert chat_id == ADMIN_CHAT
        assert "Server xatosi" in text
        assert "POST /api/v1/sales/&lt;int:pk&gt;/boom/" in text
        assert "ZeroDivisionError" in text
        assert "apps/platform_alerts/tests/urls_boom.py:" in text
        assert "(boom)" in text
        for leaked in ("4521", "parol-1234", "Ali", "hunter2"):
            assert leaked not in text

    def test_the_same_error_is_sent_once_per_window_then_reports_repeats(self, web, linked_admin, queued):
        for _ in range(4):
            web.get("/api/v1/sales/1/boom/")
        assert len(messages(queued)) == 1

        services.alert_cache().delete_many(
            [key for key in ["platform-alerts:error:" + sig for sig in self.signatures()]]
        )
        web.get("/api/v1/sales/2/boom/")

        assert len(messages(queued)) == 2
        assert "yana 3 marta takrorlangan" in messages(queued)[1][1]
        assert services.last_24_hours("errors") == 5

    @staticmethod
    def signatures():
        client = services.alert_cache()._cache.get_client(None, write=True)
        return [key.decode().rsplit("platform-alerts:error:", 1)[1] for key in client.scan_iter("*platform-alerts:error:*")]

    def test_at_most_twenty_error_messages_an_hour(self, linked_admin, queued):
        for number in range(25):
            services.report_error(source="request", place=f"GET /x{number}/", error="ValueError")

        assert len(messages(queued)) == services.ERROR_ALERTS_PER_HOUR

    def test_a_handled_response_sends_nothing(self, web, linked_admin, queued):
        assert web.get("/api/v1/fine/").status_code == 200
        assert web.get("/api/v1/nowhere/").status_code == 404

        queued.assert_not_called()

    def test_errors_switched_off_send_nothing_but_still_count(self, web, linked_admin, queued):
        from apps.platform_alerts.models import PlatformAlertSettings

        PlatformAlertSettings.objects.create(admin=linked_admin, errors=False)
        web.get("/api/v1/sales/1/boom/")

        queued.assert_not_called()
        assert services.last_24_hours("errors") == 1

    def test_a_broken_cache_never_breaks_the_request_twice(self, web, linked_admin, queued):
        with patch("apps.platform_alerts.services.alert_cache", side_effect=ConnectionError):
            response = web.get("/api/v1/sales/1/boom/")

        assert response.status_code == 500
        queued.assert_not_called()


class TestTaskFailures:
    def test_a_failed_task_is_reported_with_its_name(self, linked_admin, queued):
        error, tb = failing_traceback()

        on_task_failure(sender=FakeTask("apps.cashbox.tasks.send_daily_report_for_tenant_task"), exception=error, traceback=tb)

        [(_chat, text)] = messages(queued)
        assert "Fon vazifasi yiqildi" in text
        assert "apps.cashbox.tasks.send_daily_report_for_tenant_task" in text
        assert "KeyError" in text
        assert "missing" not in text
        assert services.last_24_hours("task_failures") == 1

    @pytest.mark.parametrize(
        "name",
        ["apps.sales.tasks.send_async_telegram_message_task", "apps.platform_alerts.tasks.deliver_admin_alert_task"],
    )
    def test_telegram_delivery_failures_are_only_counted(self, linked_admin, queued, name):
        on_task_failure(sender=FakeTask(name), exception=RuntimeError("x"), traceback=None)

        queued.assert_not_called()
        assert services.last_24_hours("telegram_failures") == 1

    def test_the_celery_signal_is_connected(self, linked_admin, queued):
        from celery.signals import task_failure

        error, tb = failing_traceback()
        task_failure.send(sender=FakeTask("apps.inventory.tasks.check_and_send_low_stock_reports_task"), exception=error, traceback=tb)

        assert "check_and_send_low_stock_reports_task" in messages(queued)[0][1]


class TestDeliveryTask:
    def test_delivery_retries_on_failure(self):
        from apps.platform_alerts.tasks import deliver_admin_alert_task

        with patch("apps.platform_alerts.tasks.send_telegram_message", return_value=False):
            with pytest.raises(RuntimeError):
                deliver_admin_alert_task.run("1", "x")

    def test_delivery_uses_html(self):
        from apps.platform_alerts.tasks import deliver_admin_alert_task

        with patch("apps.platform_alerts.tasks.send_telegram_message", return_value=True) as send:
            assert deliver_admin_alert_task.run("1", "<b>x</b>") is True
        send.assert_called_once_with("1", "<b>x</b>", parse_mode="HTML")


def test_safe_path_hides_ids_and_tokens():
    assert services.safe_path("/r/9f8e7d6c5b4a39281706f5e4d3c2b1a0/pdf/") == "/r/*/pdf/"
    assert services.safe_path("/api/v1/sales/123/") == "/api/v1/sales/*/"
