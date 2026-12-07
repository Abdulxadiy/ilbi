"""Messages for the platform administrator: errors, health, releases, security, reviews.

Nothing here goes to a shop. The texts carry platform facts only: where an
error happened and its type, never request bodies, customer, product or money
details, passwords or keys. Every entry point swallows its own failures: a
message about a problem must never become a second problem.
"""

import datetime
import hashlib
import json
import logging
import re
import traceback
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.tg_bot.formatting import escape_html

from . import kinds
from .recipients import admin_alert_chats, alert_cache

logger = logging.getLogger(__name__)

ERROR_WINDOW_SECONDS = 30 * 60
ERROR_ALERTS_PER_HOUR = 20
COUNTER_SECONDS = 26 * 3600
SEEN_DEVICES_KEEP = 20
SEEN_DEVICES_DAYS = 90


def enabled() -> bool:
    """Only the live server sends; a desktop replica has no platform to report on."""
    return not getattr(settings, "DESKTOP_MODE", False)


def local_time_text(moment=None) -> str:
    return timezone.localtime(moment or timezone.now()).strftime("%d.%m.%Y %H:%M")


def site_link(path: str) -> str:
    return settings.FRONTEND_URL.rstrip("/") + path


def _queue(chat_id: str, text: str) -> None:
    from .tasks import deliver_admin_alert_task

    # retry=False: a broker that is down must not hold a failing request for long.
    deliver_admin_alert_task.apply_async(args=(chat_id, text), retry=False)


def notify(kind: str, text: str, *, chats=None) -> int:
    """Queue ``text`` (HTML) to every admin chat that wants ``kind``; how many were queued."""
    if not enabled():
        return 0
    try:
        chats = admin_alert_chats(kind) if chats is None else chats
    except Exception:
        logger.warning("Platform alert recipients unavailable (%s)", kind)
        return 0
    queued = 0
    for chat_id in chats:
        try:
            _queue(chat_id, text)
            queued += 1
        except Exception:
            logger.warning("Platform alert could not be queued (%s)", kind)
    return queued


def notify_on_commit(kind: str, text: str) -> None:
    transaction.on_commit(lambda: notify(kind, text), robust=True)


# Counters for the daily summary, in hourly buckets so "the last 24 hours" is exact to the hour.

def _hour(moment=None) -> str:
    return (moment or timezone.now()).astimezone(datetime.timezone.utc).strftime("%Y%m%d%H")


def count(name: str, amount: int = 1) -> None:
    key = f"platform-alerts:count:{name}:{_hour()}"
    try:
        cache = alert_cache()
        cache.add(key, 0, timeout=COUNTER_SECONDS)
        cache.incr(key, amount)
    except Exception:
        logger.debug("Platform alert counter %s not updated", name)


def last_24_hours(name: str, now=None) -> int | None:
    """The count of the last 24 hours, or None when the cache cannot be read."""
    now = now or timezone.now()
    keys = [f"platform-alerts:count:{name}:{_hour(now - datetime.timedelta(hours=hours))}" for hours in range(24)]
    try:
        return sum(int(value) for value in alert_cache().get_many(keys).values())
    except Exception:
        return None


# Errors

_NUMBERED = re.compile(r"\d")
_API_VERSION = re.compile(r"v\d{1,2}")


def safe_path(path: str) -> str:
    """A request path without ids or tokens: such segments become ``*``."""
    parts = [
        "*" if ((_NUMBERED.search(part) and not _API_VERSION.fullmatch(part)) or len(part) > 24) else part
        for part in (path or "/").split("/")
    ]
    return "/".join(parts)[:160] or "/"


def request_place(request) -> str:
    match = getattr(request, "resolver_match", None)
    route = getattr(match, "route", "") if match is not None else ""
    path = "/" + route.lstrip("^").rstrip("$") if route else safe_path(getattr(request, "path", ""))
    return f"{getattr(request, 'method', '?')} {path}"[:200]


def code_origin(tb) -> str:
    """The deepest frame of ILBI's own code: ``apps/x/y.py:12 (name)``."""
    if tb is None:
        return ""
    base = Path(settings.BASE_DIR).resolve()
    origin = ""
    for frame in traceback.extract_tb(tb):
        path = Path(frame.filename)
        if "site-packages" in path.parts or "dist-packages" in path.parts:
            continue
        try:
            relative = path.resolve().relative_to(base)
        except (ValueError, OSError):
            continue
        if relative.parts and relative.parts[0].startswith("."):
            continue
        origin = f"{relative.as_posix()}:{frame.lineno} ({frame.name})"
    return origin


def report_error(*, source: str, place: str, error: str, origin: str = "") -> bool:
    """One unexpected error. The same error is sent at most once per 30 minutes,
    and at most 20 error messages go out in an hour. True when one was queued."""
    if not enabled():
        return False
    count("errors" if source == "request" else "task_failures")
    signature = hashlib.sha256(f"{source}|{place}|{error}|{origin}".encode()).hexdigest()[:24]
    window_key = f"platform-alerts:error:{signature}"
    repeats_key = f"platform-alerts:error-repeats:{signature}"
    try:
        cache = alert_cache()
        if not cache.add(window_key, 1, timeout=ERROR_WINDOW_SECONDS):
            cache.add(repeats_key, 0, timeout=COUNTER_SECONDS)
            cache.incr(repeats_key)
            return False
        repeats = int(cache.get(repeats_key) or 0)
        cache.delete(repeats_key)
        hour_key = f"platform-alerts:error-sent:{_hour()}"
        cache.add(hour_key, 0, timeout=2 * 3600)
        if cache.incr(hour_key) > ERROR_ALERTS_PER_HOUR:
            return False
    except Exception:
        return False
    title = "Server xatosi" if source == "request" else "Fon vazifasi yiqildi"
    lines = [
        f"⚠️ <b>{title}</b>",
        f"Joy: <code>{escape_html(place)}</code>",
        f"Xato: <code>{escape_html(error)}</code>",
    ]
    if origin:
        lines.append(f"Kodda: <code>{escape_html(origin)}</code>")
    lines.append(f"Vaqt: {local_time_text()}")
    if repeats:
        lines.append(f"Oldingi xabardan beri yana {repeats} marta takrorlangan.")
    lines.append("<i>Bir xil xato 30 daqiqada bir martadan ko‘p yuborilmaydi.</i>")
    return notify(kinds.ERRORS, "\n".join(lines)) > 0


# Security

_BROWSERS = (
    ("Electron/", "ILBI ish stoli ilovasi"),
    ("Edg/", "Edge"),
    ("OPR/", "Opera"),
    ("YaBrowser/", "Yandex Browser"),
    ("Firefox/", "Firefox"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
    ("okhttp", "ILBI telefon ilovasi"),
    ("Expo", "ILBI telefon ilovasi"),
)
_SYSTEMS = (
    ("Windows", "Windows"),
    ("Android", "Android"),
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Mac OS X", "macOS"),
    ("Linux", "Linux"),
)


def describe_device(user_agent: str) -> str:
    agent = user_agent or ""
    browser = next((name for marker, name in _BROWSERS if marker in agent), "Noma’lum dastur")
    system = next((name for marker, name in _SYSTEMS if marker in agent), "noma’lum tizim")
    return f"{browser} · {system}"


def _remember_device(admin, fingerprint: str) -> bool:
    """True when this device was not seen in the last 90 days (and remember it now)."""
    from .models import PlatformAlertState

    now = timezone.now()
    cutoff = now - datetime.timedelta(days=SEEN_DEVICES_DAYS)
    with transaction.atomic():
        state, _ = PlatformAlertState.objects.select_for_update().get_or_create(
            key=f"admin-devices:{admin.pk}", defaults={"value": {}}
        )
        seen = {
            key: when
            for key, when in (state.value or {}).items()
            if datetime.datetime.fromisoformat(when) >= cutoff
        }
        new = fingerprint not in seen
        seen[fingerprint] = now.isoformat()
        newest = sorted(seen.items(), key=lambda item: item[1], reverse=True)[:SEEN_DEVICES_KEEP]
        state.value = dict(newest)
        state.save(update_fields=["value", "updated_at"])
    return new


def admin_signed_in(user, request) -> bool:
    """Tell the administrators when an admin account signs in from a new device or address."""
    if not enabled() or getattr(user, "role", None) != "platform_admin":
        return False
    try:
        from apps.core.utils.client_ip import client_ip

        address = client_ip(request)
        device = describe_device(request.META.get("HTTP_USER_AGENT", ""))
        fingerprint = hashlib.sha256(json.dumps([address, device]).encode()).hexdigest()[:24]
        if not _remember_device(user, fingerprint):
            return False
        text = "\n".join(
            [
                "🔐 <b>Admin hisobiga yangi qurilmadan kirildi</b>",
                f"Hisob: <code>{escape_html(user.username or user.phone_number)}</code>",
                f"Qurilma: {escape_html(device)}",
                f"IP: <code>{escape_html(address)}</code>",
                f"Vaqt: {local_time_text()}",
                "Bu siz bo‘lmasangiz, darhol parolni almashtiring.",
            ]
        )
        return notify(kinds.SECURITY, text) > 0
    except Exception:
        logger.warning("Admin sign-in alert failed")
        return False


def account_banned(user_id: int) -> bool:
    """A login ban (three one-day locks in a row) closed an account."""
    if not enabled():
        return False
    try:
        from apps.accounts.models import User

        user = User.objects.filter(pk=user_id).first()
        if user is None:
            return False
        text = "\n".join(
            [
                "⛔ <b>Hisob bloklandi</b>",
                f"Hisob: <code>{escape_html(user.username or user.phone_number)}</code> ({escape_html(user.get_role_display())})",
                "Sabab: parol to‘g‘ri kiritilgan, lekin Telegram kodi qayta-qayta xato: "
                "uch marta bir kunlik qulfdan keyin hisob yopildi.",
                f"Vaqt: {local_time_text()}",
                f"Tekshirib, kerak bo‘lsa blokdan chiqaring: {site_link('/accounts')}",
            ]
        )
        return notify(kinds.SECURITY, text) > 0
    except Exception:
        logger.warning("Account ban alert failed")
        return False


# Work waiting for the administrator

def seller_profile_submitted(profile) -> None:
    if not enabled():
        return
    try:
        text = "\n".join(
            [
                "📝 <b>Sotuvchi profili tekshiruvni kutyapti</b>",
                f"Nomi: {escape_html(profile.official_name)}",
                f"Shakli: {escape_html(profile.get_legal_form_display())}",
                f"Ko‘rib chiqish: {site_link('/seller-profiles/review')}",
            ]
        )
        notify_on_commit(kinds.REVIEWS, text)
    except Exception:
        logger.warning("Seller profile alert failed")
