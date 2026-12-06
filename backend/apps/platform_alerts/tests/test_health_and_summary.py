"""Health problems, new versions and the daily platform summary."""

import datetime
import ssl
from collections import namedtuple
from decimal import Decimal
from unittest.mock import patch

import pytest
from django.utils import timezone

from apps.platform_alerts import health, services
from apps.platform_alerts.health import Check
from apps.platform_alerts.models import PlatformAlertSettings, PlatformAlertState
from apps.platform_alerts.summary import daily_summary_text
from apps.platform_alerts.tasks import (
    announce_release,
    check_platform_health_task,
    record_health,
    send_daily_platform_summaries_task,
)
from tests.factories import SaleFactory

from .conftest import ADMIN_CHAT, messages

pytestmark = pytest.mark.django_db

Usage = namedtuple("Usage", "total used free")
GB = 1024**3


class TestHealthTransitions:
    def test_a_problem_is_sent_on_the_second_failed_run_and_once_only(self, linked_admin, queued):
        down = [Check("database", False, "baza javob bermayapti")]

        record_health(down)
        assert messages(queued) == []
        record_health(down)
        record_health(down)

        [(chat_id, text)] = messages(queued)
        assert chat_id == ADMIN_CHAT
        assert "Muammo: Ma’lumotlar bazasi" in text
        assert "baza javob bermayapti" in text

    def test_recovery_is_sent_after_an_alerted_problem(self, linked_admin, queued):
        record_health([Check("disk", False, "5% bo‘sh")])
        record_health([Check("disk", False, "5% bo‘sh")])
        record_health([Check("disk", True, "40% bo‘sh")])

        texts = [text for _chat, text in messages(queued)]
        assert len(texts) == 2
        assert "Tuzaldi: Disk joyi" in texts[1]

    def test_a_single_blip_sends_nothing(self, linked_admin, queued):
        record_health([Check("site", False, "sayt javob bermayapti")])
        record_health([Check("site", True, "javob kodi 200")])

        queued.assert_not_called()

    def test_not_applicable_checks_are_ignored(self, linked_admin, queued):
        record_health([Check("ssl", None)])
        record_health([Check("ssl", None)])

        queued.assert_not_called()


class TestChecks:
    @pytest.mark.parametrize(
        ("usage", "ok"),
        [
            (Usage(100 * GB, 50 * GB, 50 * GB), True),
            (Usage(100 * GB, 95 * GB, 5 * GB), False),
            (Usage(10 * GB, 8.5 * GB, 1.5 * GB), False),
        ],
    )
    def test_disk(self, usage, ok):
        with patch("apps.platform_alerts.health.disk_usage", return_value=usage):
            check = health.check_disk()

        assert check.ok is ok
        assert "bo‘sh" in check.detail

    def test_queue_backlog(self, settings):
        settings.CELERY_BROKER_URL = "redis://localhost:6380/1"
        with patch("redis.Redis.llen", return_value=health.QUEUE_LIMIT + 1):
            assert health.check_queue().ok is False
        with patch("redis.Redis.llen", return_value=3):
            assert health.check_queue().ok is True

    def test_site_and_certificate(self):
        with patch("apps.platform_alerts.health.probe_site", return_value=(200, 60)):
            site, certificate = health.site_checks()
        assert (site.ok, certificate.ok, certificate.detail) == (True, True, "60 kun qoldi")

        with patch("apps.platform_alerts.health.probe_site", return_value=(502, 10)):
            site, certificate = health.site_checks()
        assert (site.ok, certificate.ok) == (False, False)

        with patch("apps.platform_alerts.health.probe_site", side_effect=ssl.SSLCertVerificationError("expired")):
            site, certificate = health.site_checks()
        assert (site.ok, certificate.ok) == (False, False)

        with patch("apps.platform_alerts.health.probe_site", side_effect=ConnectionRefusedError):
            site, certificate = health.site_checks()
        assert (site.ok, certificate.ok) == (False, None)

    def test_probe_is_skipped_off_https(self, settings):
        settings.FRONTEND_URL = "http://localhost:5173"

        assert health.probe_site() is None

    def test_probe_uses_the_edge_host_with_the_public_name(self, settings):
        settings.FRONTEND_URL = "https://ilbi.example"
        settings.PLATFORM_HEALTH_EDGE_HOST = "frontend"
        with patch("socket.create_connection", side_effect=ConnectionRefusedError) as connect:
            with pytest.raises(ConnectionRefusedError):
                health.probe_site()

        assert connect.call_args.args[0] == ("frontend", 443)


class TestRelease:
    def test_each_version_is_announced_once(self, linked_admin, queued, settings):
        settings.APP_VERSION = "1.15.0"
        assert announce_release() is True
        assert announce_release() is False

        settings.APP_VERSION = "1.15.1"
        assert announce_release() is True

        texts = [text for _chat, text in messages(queued)]
        assert "ILBI v1.15.0 ishga tushdi" in texts[0]
        assert "Oldingi versiya: v1.15.0" in texts[1]
        assert PlatformAlertState.objects.get(key="release").value["version"] == "1.15.1"

    def test_health_task_runs_checks_and_release(self, linked_admin, queued, settings):
        settings.APP_VERSION = "1.15.0"
        checks = [Check("database", True), Check("disk", True, "50% bo‘sh (10.0 GB / 20.0 GB)")]
        with patch("apps.platform_alerts.tasks.run_checks", return_value=checks):
            result = check_platform_health_task()

        assert result["release"] is True
        assert result["checks"] == {"database": True, "disk": True}


class TestDailySummary:
    def test_text_has_counts_and_server_state_but_no_money(self, linked_admin, tenant, settings):
        settings.APP_VERSION = "1.15.0"
        SaleFactory(tenant=tenant, total_amount=Decimal("987654.00"))
        services.count("errors", 3)
        services.count("telegram_failures")
        record_health([Check("disk", True, "50% bo‘sh (10.0 GB / 20.0 GB)"), Check("ssl", True, "60 kun qoldi")])

        text = daily_summary_text()

        assert "kunlik hisobot" in text and "v1.15.0" in text
        assert "Faol: 1" in text
        assert "Cheklar soni: 1" in text
        assert "Server xatolari: 3" in text
        assert "Yetkazilmagan Telegram xabarlari: 1" in text
        assert "Disk: 50% bo‘sh" in text and "SSL sertifikati: 60 kun qoldi" in text
        assert "hammasi joyida" in text
        assert "987" not in text

    def test_sent_once_a_day_after_the_chosen_time(self, linked_admin, queued):
        PlatformAlertSettings.objects.create(admin=linked_admin, daily_summary_time=datetime.time(9, 0))
        today = timezone.localdate()
        tz = timezone.get_current_timezone()
        before = timezone.make_aware(datetime.datetime.combine(today, datetime.time(8, 55)), tz)
        after = timezone.make_aware(datetime.datetime.combine(today, datetime.time(9, 5)), tz)

        assert send_daily_platform_summaries_task(now=before) == 0
        assert send_daily_platform_summaries_task(now=after) == 1
        assert send_daily_platform_summaries_task(now=after + datetime.timedelta(minutes=5)) == 0
        assert send_daily_platform_summaries_task(now=after + datetime.timedelta(days=1)) == 1
        assert len(messages(queued)) == 2

    def test_switched_off_summary_is_not_sent(self, linked_admin, queued):
        PlatformAlertSettings.objects.create(admin=linked_admin, daily_summary=False, daily_summary_time=datetime.time(0, 0))

        assert send_daily_platform_summaries_task() == 0
        queued.assert_not_called()
