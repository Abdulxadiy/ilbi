import datetime
import logging

from celery import shared_task
from django.conf import settings
from django.db import DatabaseError, transaction
from django.utils import timezone

from apps.tg_bot.formatting import escape_html
from apps.tg_bot.services import send_telegram_message

from . import kinds
from .health import run_checks
from .recipients import admin_targets, alert_cache
from .services import enabled, local_time_text, notify
from .summary import LAST_HEALTH_KEY, daily_summary_text

logger = logging.getLogger(__name__)

DELIVER_TASK = "apps.platform_alerts.tasks.deliver_admin_alert_task"
FAILS_BEFORE_ALERT = 2
HEALTH_STATE_SECONDS = 7 * 24 * 3600


@shared_task(
    name=DELIVER_TASK,
    autoretry_for=(RuntimeError,),
    retry_kwargs={"max_retries": 3, "countdown": 15},
)
def deliver_admin_alert_task(chat_id: str, text: str) -> bool:
    if not send_telegram_message(chat_id, text, parse_mode="HTML"):
        raise RuntimeError("Platform alert delivery failed")
    return True


def _health_state_key(name: str) -> str:
    return f"platform-alerts:health:{name}"


def _minutes_since(iso: str | None) -> int | None:
    if not iso:
        return None
    try:
        started = datetime.datetime.fromisoformat(iso)
    except ValueError:
        return None
    return max(0, int((timezone.now() - started).total_seconds() // 60))


def record_health(checks) -> list[str]:
    """Update each check's state; send a message when a problem starts or clears."""
    cache = alert_cache()
    now = timezone.now()
    sent = []
    for check in checks:
        if check.ok is None:
            continue
        key = _health_state_key(check.name)
        state = cache.get(key) or {"fails": 0, "alerted": False, "since": None}
        if check.ok:
            if state.get("alerted"):
                minutes = _minutes_since(state.get("since"))
                lasted = f" (muammo taxminan {minutes} daqiqa davom etdi)" if minutes is not None else ""
                notify(kinds.HEALTH, f"🟢 <b>Tuzaldi: {escape_html(check.label)}</b>{lasted}\nVaqt: {local_time_text(now)}")
                sent.append(f"ok:{check.name}")
            state = {"fails": 0, "alerted": False, "since": None}
        else:
            state["fails"] = int(state.get("fails", 0)) + 1
            state["since"] = state.get("since") or now.isoformat()
            if state["fails"] >= FAILS_BEFORE_ALERT and not state.get("alerted"):
                detail = f": {escape_html(check.detail)}" if check.detail else ""
                notify(
                    kinds.HEALTH,
                    f"🔴 <b>Muammo: {escape_html(check.label)}</b>{detail}\n"
                    f"Boshlangan: {local_time_text(datetime.datetime.fromisoformat(state['since']))}\n"
                    "Tuzalganda alohida xabar keladi.",
                )
                state["alerted"] = True
                sent.append(f"problem:{check.name}")
        cache.set(key, state, timeout=HEALTH_STATE_SECONDS)
    cache.set(
        LAST_HEALTH_KEY,
        {
            "at": now.isoformat(),
            "checks": {check.name: {"ok": check.ok, "detail": check.detail} for check in checks},
        },
        timeout=HEALTH_STATE_SECONDS,
    )
    return sent


def announce_release() -> bool:
    """Once per version: tell the administrators the new version is running."""
    from .models import PlatformAlertState

    version = settings.APP_VERSION
    with transaction.atomic():
        state, _ = PlatformAlertState.objects.select_for_update().get_or_create(key="release", defaults={"value": {}})
        previous = (state.value or {}).get("version")
        if previous == version:
            return False
        state.value = {"version": version, "at": timezone.now().isoformat()}
        state.save(update_fields=["value", "updated_at"])
    lines = [f"🚀 <b>ILBI v{escape_html(version)} ishga tushdi</b>"]
    if previous:
        lines.append(f"Oldingi versiya: v{escape_html(previous)}")
    lines.append(f"Vaqt: {local_time_text()}")
    notify(kinds.RELEASES, "\n".join(lines))
    return True


@shared_task(name="apps.platform_alerts.tasks.check_platform_health_task")
def check_platform_health_task():
    if not enabled():
        return {}
    checks = run_checks()
    sent = record_health(checks)
    database_up = next((check.ok for check in checks if check.name == "database"), True)
    released = False
    if database_up:
        try:
            released = announce_release()
        except DatabaseError:
            logger.warning("Release announcement skipped: database unavailable")
    return {"checks": {check.name: check.ok for check in checks}, "sent": sent, "release": released}


@shared_task(name="apps.platform_alerts.tasks.send_daily_platform_summaries_task")
def send_daily_platform_summaries_task(now=None):
    """Every five minutes: each administrator gets the summary once a day, at their chosen time."""
    from .models import PlatformAlertState

    if not enabled():
        return 0
    moment = now or timezone.now()
    local = timezone.localtime(moment)
    today = local.date().isoformat()
    text = None
    sent = 0
    for admin, row, chats in admin_targets(kinds.DAILY_SUMMARY):
        if local.time() < row.daily_summary_time:
            continue
        with transaction.atomic():
            state, _ = PlatformAlertState.objects.select_for_update().get_or_create(
                key=f"daily-summary:{admin.pk}", defaults={"value": {}}
            )
            if (state.value or {}).get("day") == today:
                continue
            state.value = {"day": today}
            state.save(update_fields=["value", "updated_at"])
        text = text or daily_summary_text(moment)
        if notify(kinds.DAILY_SUMMARY, text, chats=chats):
            sent += 1
    return sent


@shared_task(
    name="apps.platform_alerts.tasks.send_platform_alert_test_task",
    autoretry_for=(RuntimeError,),
    retry_kwargs={"max_retries": 3, "countdown": 10},
)
def send_platform_alert_test_task(admin_id: int) -> bool:
    from apps.accounts.models import User
    from apps.tg_bot.identity import current_bot_id

    from .recipients import chats_for, settings_for

    admin = User.objects.filter(pk=admin_id, role="platform_admin", is_active=True).first()
    bot_id = current_bot_id()
    if admin is None or not bot_id:
        return False
    row = settings_for(admin)
    chosen = [label for kind, label in kinds.KINDS.items() if row.wants(kind)]
    text = "\n".join(
        [
            "✅ <b>ILBI: platforma xabarlari uchun sinov</b>",
            "Yoqilgan: " + (escape_html(", ".join(chosen)) if chosen else "hech biri"),
            f"Kunlik hisobot vaqti: {row.daily_summary_time.strftime('%H:%M')}",
        ]
    )
    failed = False
    for chat_id in chats_for(admin, row, bot_id=bot_id):
        if not send_telegram_message(chat_id, text, parse_mode="HTML"):
            failed = True
    if failed:
        raise RuntimeError("Platform alert test delivery failed")
    return True
