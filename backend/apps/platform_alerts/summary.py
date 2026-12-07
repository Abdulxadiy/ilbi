"""The administrator's daily platform summary: counts only, no shop's money or customers."""

import datetime

from django.conf import settings
from django.utils import timezone

from . import backups
from .health import LABELS
from .recipients import alert_cache
from .services import last_24_hours, local_time_text

LAST_HEALTH_KEY = "platform-alerts:health:last"


def _number(value) -> str:
    return "noma’lum" if value is None else f"{value:,}".replace(",", " ")


def platform_counts(now=None) -> dict:
    from apps.accounts.models import User
    from apps.sales.models import Sale
    from apps.support.models import Conversation
    from apps.tenants.models import SellerProfile, Tenant, TenantPause

    now = now or timezone.now()
    since = now - datetime.timedelta(hours=24)
    return {
        "active_tenants": Tenant.objects.filter(is_active=True).count(),
        "new_tenants": Tenant.objects.filter(created_at__gte=since).count(),
        "paused_tenants": TenantPause.objects.count(),
        "accounts": User.objects.count(),
        "blocked_accounts": User.objects.filter(is_active=False).count(),
        "receipts": Sale.objects.filter(created_at__gte=since).count(),
        "support_waiting": Conversation.objects.filter(status="waiting").count(),
        "support_active": Conversation.objects.filter(status="active").count(),
        "seller_pending": SellerProfile.objects.filter(status=SellerProfile.STATUS_PENDING).count(),
    }


def last_health() -> dict:
    try:
        return alert_cache().get(LAST_HEALTH_KEY) or {}
    except Exception:
        return {}


def daily_summary_text(now=None) -> str:
    now = now or timezone.now()
    counts = platform_counts(now)
    health = last_health()
    checks = health.get("checks", {})
    problems = [LABELS.get(name, name) for name, row in checks.items() if row.get("ok") is False]
    lines = [
        "📊 <b>ILBI platformasi: kunlik hisobot</b>",
        f"{local_time_text(now)} · v{settings.APP_VERSION}",
        "",
        "<b>Do‘konlar</b>",
        f"• Faol: {_number(counts['active_tenants'])} (so‘nggi 24 soatda yangi: {_number(counts['new_tenants'])})",
        f"• To‘xtatilgan: {_number(counts['paused_tenants'])}",
        "<b>Hisoblar</b>",
        f"• Jami: {_number(counts['accounts'])}, bloklangan: {_number(counts['blocked_accounts'])}",
        "<b>So‘nggi 24 soat</b>",
        f"• Cheklar soni: {_number(counts['receipts'])}",
        f"• Server xatolari: {_number(last_24_hours('errors', now))}",
        f"• Yiqilgan fon vazifalari: {_number(last_24_hours('task_failures', now))}",
        f"• Yetkazilmagan Telegram xabarlari: {_number(last_24_hours('telegram_failures', now))}",
        "<b>Kutayotgan ishlar</b>",
        f"• Yordam murojaatlari: kutmoqda {_number(counts['support_waiting'])}, faol {_number(counts['support_active'])}",
        f"• Tekshiruvdagi sotuvchi profillari: {_number(counts['seller_pending'])}",
        "<b>Server</b>",
    ]
    if "disk" in checks and checks["disk"].get("detail"):
        lines.append(f"• Disk: {checks['disk']['detail']}")
    if "ssl" in checks and checks["ssl"].get("detail"):
        lines.append(f"• SSL sertifikati: {checks['ssl']['detail']}")
    try:
        lines.extend(backups.summary_lines())
    except Exception:
        lines.append("• Zaxira: holatini o‘qib bo‘lmadi")
    if not checks:
        lines.append("• Holat tekshiruvi hali natija bermagan")
    elif problems:
        lines.append("• Muammo: " + ", ".join(problems))
    else:
        lines.append("• Holat: hammasi joyida")
    return "\n".join(lines)
