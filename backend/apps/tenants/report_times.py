"""When a shop's scheduled Telegram report is due.

Celery beat looks every five minutes. A report goes out at the first look after its time, and
still within ``REPORT_WINDOW`` of it when the workers were down at that moment (a deploy, a
restart). The time may be the last minutes of the day: its report then goes out just past
midnight.
"""

from datetime import timedelta

REPORT_WINDOW = timedelta(minutes=30)


def due_report_time(at, *, now, last_sent):
    """The report time that has come and has not been answered yet (an aware datetime in the
    shop's time zone), or None. ``now`` is local; ``last_sent`` is the last report of this kind."""
    if at is None:
        return None
    scheduled = now.replace(hour=at.hour, minute=at.minute, second=0, microsecond=0)
    if scheduled > now:
        scheduled -= timedelta(days=1)
    if now - scheduled >= REPORT_WINDOW or (last_sent and last_sent >= scheduled):
        return None
    return scheduled
