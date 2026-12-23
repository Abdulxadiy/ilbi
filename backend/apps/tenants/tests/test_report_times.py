"""When a shop's scheduled reports go out (apps.tenants.report_times)."""

from datetime import datetime, time, timedelta
from unittest.mock import patch

import pytest
from django.utils import timezone

from apps.cashbox.tasks import check_and_send_daily_reports_task
from apps.inventory.tasks import check_and_send_low_stock_reports_task
from apps.tenants.report_times import due_report_time


def at(day, hour, minute=0):
    return timezone.make_aware(datetime(2026, 12, day, hour, minute, 7))


@pytest.mark.parametrize("report_time, now, last_sent, expected", [
    (time(22, 0), at(10, 22, 0), at(9, 22, 0), at(10, 22, 0)),
    (time(22, 0), at(10, 21, 55), at(9, 22, 0), None),  # not yet
    (time(22, 0), at(10, 22, 5), at(10, 22, 0), None),  # answered
    (time(22, 0), at(10, 22, 20), at(9, 22, 0), at(10, 22, 0)),  # the workers were down at 22:00
    (time(22, 0), at(10, 23, 0), at(9, 22, 0), None),  # too late for this day
    (time(22, 0), at(10, 22, 0), at(10, 10, 15), at(10, 22, 0)),  # sent by hand in the morning
    (time(23, 58), at(11, 0, 0), at(10, 0, 0), at(10, 23, 58)),  # answered just past midnight
    (time(23, 58), at(11, 0, 5), at(11, 0, 0), None),
    (time(9, 0), at(10, 9, 0), None, at(10, 9, 0)),
    (None, at(10, 9, 0), None, None),
])
def test_a_report_is_due_once_after_its_time(report_time, now, last_sent, expected):
    due = due_report_time(report_time, now=now, last_sent=last_sent)
    assert due == (expected and expected.replace(second=0))


@pytest.mark.django_db
def test_a_weekly_report_just_before_midnight_belongs_to_its_own_day(tenant):
    now = at(11, 0, 0)  # a Friday; the report time was Thursday 23:58
    tenant.low_stock_report_time = tenant.daily_report_time = time(23, 58)
    tenant.low_stock_frequency = "weekly"
    tenant.low_stock_weekday = 4
    tenant.save()
    with (
        patch("django.utils.timezone.now", return_value=now),
        patch("apps.inventory.tasks.send_low_stock_report_for_tenant_task.delay") as low_stock,
        patch("apps.cashbox.tasks.send_daily_report_for_tenant_task.delay") as daily,
    ):
        assert check_and_send_low_stock_reports_task() == 1
        assert check_and_send_daily_reports_task() == 1
    with patch("django.utils.timezone.now", return_value=now + timedelta(minutes=5)):
        assert check_and_send_low_stock_reports_task() == 0
        assert check_and_send_daily_reports_task() == 0
    low_stock.assert_called_once_with(tenant.id)
    daily.assert_called_once_with(tenant.id)
