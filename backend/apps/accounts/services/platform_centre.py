"""What the platform administrator's control centre shows.

Counts and states only: no shop's money, goods or customers. Everything here is
read from what the platform already records (health checks, the backup report,
the hourly error counters, the register of sign-ins), so opening the page costs
a handful of counting queries and starts nothing.
"""

import datetime

from django.conf import settings
from django.db.models import Count
from django.utils import timezone

from apps.accounts.models import AuthSession
from apps.accounts.services import auth_sessions

DANGER = "danger"
WARNING = "warning"


def _health():
    from apps.platform_alerts import services
    from apps.platform_alerts.health import LABELS
    from apps.platform_alerts.summary import last_health

    last = last_health()
    checks = last.get("checks") or {}
    return {
        "enabled": services.enabled(),
        "at": last.get("at"),
        "checks": [
            {"name": name, "label": label, "ok": checks[name].get("ok"), "detail": checks[name].get("detail", "")}
            for name, label in LABELS.items()
            if name in checks
        ],
    }


def _backup():
    from apps.platform_alerts import backups

    try:
        return backups.status_for_api()
    except Exception:
        return None


def _day(now):
    from apps.platform_alerts.services import last_24_hours

    return {name: last_24_hours(name, now) for name in ("errors", "task_failures", "telegram_failures")}


def _sessions(now):
    since = now - datetime.timedelta(hours=24)
    live = AuthSession.objects.filter(ended_at__isnull=True, expires_at__gt=now)
    by_client = dict(live.values_list("client").annotate(total=Count("pk")))
    ended = dict(
        AuthSession.objects.filter(ended_at__gte=since).values_list("end_reason").annotate(total=Count("pk"))
    )
    return {
        **{client: by_client.get(client, 0) for client, _ in AuthSession.CLIENT_CHOICES},
        "administrators": live.filter(user__role="platform_admin").count(),
        "opened_24h": AuthSession.objects.filter(created_at__gte=since).count(),
        "idle_ended_24h": ended.get(AuthSession.END_IDLE, 0),
        "ended_by_admin_24h": ended.get(AuthSession.END_BY_ADMIN, 0),
    }


def _policy(admin):
    return {
        "web_idle_minutes": settings.WEB_SESSION_IDLE_MINUTES,
        "admin_idle_minutes": int(auth_sessions.idle_limit(admin).total_seconds() // 60),
        "access_minutes": settings.WEB_ACCESS_TOKEN_MINUTES,
    }


def attention(counts, health, backup, day):
    """What needs the administrator now, the most urgent first; empty when all is well."""
    rows = []

    def add(level, key, title, detail="", to=""):
        rows.append({"level": level, "key": key, "title": title, "detail": detail, "to": to})

    for check in health["checks"]:
        if check["ok"] is False:
            add(DANGER, f"health:{check['name']}", f"{check['label']}: muammo", check["detail"])
    last = (backup or {}).get("last")
    if last and last.get("status") != "ok":
        add(DANGER, "backup", "Oxirgi zaxira nusxa olinmadi", last.get("detail") or "", "/services")
    if day.get("errors"):
        add(WARNING, "errors", f"So‘nggi 24 soatda {day['errors']} ta server xatosi", "Tafsiloti Telegram xabarida.")
    if day.get("task_failures"):
        add(WARNING, "task_failures", f"So‘nggi 24 soatda {day['task_failures']} ta fon vazifasi yiqildi")
    if day.get("telegram_failures"):
        add(WARNING, "telegram_failures", f"{day['telegram_failures']} ta Telegram xabari yetkazilmadi", "", "/services")
    if counts["support_waiting"]:
        add(WARNING, "support", f"{counts['support_waiting']} ta murojaat javob kutmoqda", "", "/support")
    if counts["seller_pending"]:
        add(
            WARNING,
            "seller",
            f"{counts['seller_pending']} ta sotuvchi profili tekshiruvda",
            "",
            "/seller-profiles/review",
        )
    return rows


def build(admin, now=None) -> dict:
    from apps.platform_alerts.summary import platform_counts
    from apps.tenants.models import Tenant

    now = now or timezone.now()
    counts = {**platform_counts(now), "tenants": Tenant.objects.count()}
    health, backup, day = _health(), _backup(), _day(now)
    return {
        "version": settings.APP_VERSION,
        "generated_at": now,
        "attention": attention(counts, health, backup, day),
        "counts": counts,
        "health": health,
        "backup": backup,
        "last_24_hours": day,
        "sessions": _sessions(now),
        "policy": _policy(admin),
    }
