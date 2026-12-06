"""Which Telegram chats receive a platform message of a given kind.

Only platform administrators: their private chat linked to the official bot
and/or the admin group they set. A shop's chats are never used here, the
mirror of ``apps.tg_bot.recipients`` (shop reports never reach an admin).
"""

import logging

from django.core.cache import caches
from django.db import DatabaseError

from .models import PlatformAlertSettings

logger = logging.getLogger(__name__)

# Kept so that "the database is down" can still be reported to someone.
_LAST_KNOWN_KEY = "platform-alerts:chats:{kind}"
_LAST_KNOWN_SECONDS = 7 * 24 * 3600


def alert_cache():
    """Redis-backed and shared by the web and Celery processes."""
    return caches["support"]


def settings_for(admin) -> PlatformAlertSettings:
    """The admin's saved settings, or the defaults (every kind, private chat)."""
    row = PlatformAlertSettings.objects.filter(admin=admin).first()
    return row or PlatformAlertSettings(admin=admin)


def chats_for(admin, row, *, bot_id) -> list[str]:
    from apps.tg_bot.identity import is_group_chat_id, is_private_chat_id
    from apps.tg_bot.models import TelegramContact

    chats = []
    if row.target in ("personal", "both"):
        contact = TelegramContact.objects.filter(phone_number=admin.phone_number, bot_id=bot_id).first()
        if contact and is_private_chat_id(contact.chat_id):
            chats.append(contact.chat_id)
    if row.target in ("group", "both") and is_group_chat_id(row.group_chat_id):
        chats.append(row.group_chat_id)
    return chats


def admin_targets(kind):
    """(admin, settings, chats) for every active administrator who wants ``kind``."""
    from apps.accounts.models import User
    from apps.accounts.services.demo_access_service import DemoAccessService
    from apps.tg_bot.identity import current_bot_id

    bot_id = current_bot_id()
    if not bot_id:
        return []
    admins = list(User.objects.filter(role="platform_admin", is_active=True).order_by("pk"))
    rows = {row.admin_id: row for row in PlatformAlertSettings.objects.filter(admin__in=admins)}
    targets = []
    for admin in admins:
        if DemoAccessService.is_blocked(admin):
            continue
        row = rows.get(admin.pk) or PlatformAlertSettings(admin=admin)
        if not row.wants(kind):
            continue
        chats = chats_for(admin, row, bot_id=bot_id)
        if chats:
            targets.append((admin, row, chats))
    return targets


def admin_alert_chats(kind) -> list[str]:
    """Every chat for ``kind``; the last known list when the database is unreachable."""
    key = _LAST_KNOWN_KEY.format(kind=kind)
    try:
        chats = list(dict.fromkeys(chat for _admin, _row, found in admin_targets(kind) for chat in found))
    except DatabaseError:
        try:
            return list(alert_cache().get(key) or [])
        except Exception:
            return []
    try:
        alert_cache().set(key, chats, timeout=_LAST_KNOWN_SECONDS)
    except Exception:
        logger.warning("Platform alert recipients could not be remembered")
    return chats
