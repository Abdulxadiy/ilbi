"""Daily allowances for visitors who are not signed in.

A guest picks their own browser key, so nothing tied to that key can limit
them. These allowances are charged to the client address instead, which
bounds how much one visitor can write into the database or push to the
operators' Telegram in a day.
"""

from django.core.cache import caches
from django.utils import timezone
from rest_framework.exceptions import APIException

from apps.core.utils.client_ip import client_bucket, client_ip

MEGABYTE = 1024 * 1024
VOICE_BYTES = 10 * MEGABYTE
GUEST_VOICE_BYTES = 5 * MEGABYTE
GUEST_DAILY_MEDIA_BYTES = 30 * MEGABYTE
GUEST_DAILY_CONVERSATIONS = 10
_ALLOWANCE_TTL = 26 * 60 * 60


class GuestAllowanceExceeded(APIException):
    status_code = 429
    default_code = "throttled"


def _charge(request, kind: str, amount: int, limit: int, message: str) -> None:
    if amount <= 0:
        return
    cache = caches["support"]
    key = f"guest_{kind}:{client_bucket(client_ip(request))}:{timezone.localdate():%Y%m%d}"
    cache.add(key, 0, timeout=_ALLOWANCE_TTL)
    try:
        total = cache.incr(key, amount)
    except ValueError:
        cache.set(key, amount, timeout=_ALLOWANCE_TTL)
        total = amount
    if total > limit:
        try:
            cache.decr(key, amount)
        except ValueError:
            pass
        raise GuestAllowanceExceeded(message)


def charge_guest_conversation(request) -> None:
    _charge(
        request, "conversations", 1, GUEST_DAILY_CONVERSATIONS,
        "Bugun bu qurilmadan juda ko‘p murojaat ochildi. Ertaga qayta urinib ko‘ring yoki mavjud suhbatda yozing.",
    )


def charge_guest_media(request, *attachments) -> None:
    _charge(
        request, "media", sum(len(item) for item in attachments if item), GUEST_DAILY_MEDIA_BYTES,
        "Bugungi rasm va ovozli xabarlar hajmi tugadi. Matn yozing yoki ertaga qayta urinib ko‘ring.",
    )
