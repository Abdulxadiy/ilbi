"""Hooks that turn unexpected failures into administrator messages.

- A request that ends in an unhandled exception (a 500) → "Server xatosi".
- A Celery task that fails after its retries → "Fon vazifasi yiqildi".
- A Telegram delivery task that fails is counted for the daily summary only:
  a shop that removed the bot from its group is the shop's matter, and an
  admin message about a failed admin message could loop.
"""

import logging
import sys

logger = logging.getLogger(__name__)

TELEGRAM_DELIVERY_TASKS = {
    "apps.sales.tasks.send_async_telegram_message_task",
    "apps.platform_alerts.tasks.deliver_admin_alert_task",
    "apps.platform_alerts.tasks.send_platform_alert_test_task",
    "apps.support.tasks.notify_operators",
    "apps.support.tasks.send_support_test",
}

_connected = False


def on_request_exception(sender, request=None, **kwargs):
    try:
        from .services import code_origin, report_error, request_place

        _type, error, tb = sys.exc_info()
        if error is None:
            return
        report_error(
            source="request",
            place=request_place(request) if request is not None else "?",
            error=type(error).__name__,
            origin=code_origin(tb),
        )
    except Exception:
        logger.warning("Request error alert failed")


def on_task_failure(sender=None, exception=None, traceback=None, **kwargs):
    try:
        from .services import code_origin, count, report_error

        name = getattr(sender, "name", "") or "?"
        if name in TELEGRAM_DELIVERY_TASKS:
            count("telegram_failures")
            return
        report_error(
            source="task",
            place=name,
            error=type(exception).__name__ if exception is not None else "?",
            origin=code_origin(traceback),
        )
    except Exception:
        logger.warning("Task failure alert failed")


def connect():
    global _connected
    if _connected:
        return
    from celery.signals import task_failure
    from django.core.signals import got_request_exception

    got_request_exception.connect(on_request_exception, dispatch_uid="platform_alerts.request_exception")
    task_failure.connect(on_task_failure, weak=False, dispatch_uid="platform_alerts.task_failure")
    _connected = True
