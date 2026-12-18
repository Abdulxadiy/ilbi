"""Which Telegram chats receive a shop's own reports.

A shop's reports (daily report, Z-report, low stock, debt warning, new sale,
the settings test message) go to the shop owner's private chat and to the
group the shop set. Each shop (branch) has its own group, so one owner's shops
can report to different groups. They never go to the platform administrator:
the owner asked on 2026-12-06 that the admin's Telegram carry only messages
meant for the admin (platform health, errors).

A platform admin cannot own a shop, but a shop's group field may still hold an
admin's chat: before audit SEC-03 a private chat ID was accepted there, and a
value saved then keeps working. So every chat that belongs to a platform admin
is dropped here, wherever the shop's settings name it: the private chat linked
to any platform admin's number, and the groups the admins set for their own
notifications.
"""

from apps.tenants.models import Tenant

PERSONAL_TARGETS = (Tenant.TARGET_PERSONAL, Tenant.TARGET_BOTH)
GROUP_TARGETS = (Tenant.TARGET_GROUP, Tenant.TARGET_BOTH)


def _clean(chat_id) -> str:
    return str(chat_id or "").strip()


def platform_admin_chats() -> set[str]:
    """Every chat that belongs to a platform administrator, active or not."""
    from apps.accounts.models import User
    from apps.platform_alerts.models import PlatformAlertSettings
    from apps.support.models import SupportTelegramSettings
    from apps.tg_bot.models import TelegramContact

    phones = User.objects.filter(role="platform_admin").values_list("phone_number", flat=True)
    chats = set(TelegramContact.objects.filter(phone_number__in=phones).values_list("chat_id", flat=True))
    chats.update(SupportTelegramSettings.objects.exclude(group_chat_id="").values_list("group_chat_id", flat=True))
    chats.update(PlatformAlertSettings.objects.exclude(group_chat_id="").values_list("group_chat_id", flat=True))
    return {_clean(chat) for chat in chats} - {""}


def owner_chat(tenant) -> str:
    """The shop owner's linked private chat, or "" when there is none."""
    from apps.tg_bot.models import TelegramContact

    owner = getattr(tenant, "owner", None)
    if owner is None or not owner.phone_number or owner.role == "platform_admin":
        return ""
    contact = TelegramContact.objects.filter(phone_number=owner.phone_number).first()
    return _clean(contact.chat_id) if contact else ""


def shop_report_chats(tenant, target, *, group_id=None) -> list[str]:
    """Chats for one shop report: the owner and/or the shop group, never an admin.

    ``target`` is one of the shop's personal/group/both/none choices.
    ``group_id`` replaces the saved group for a test of an unsaved value.
    """
    chats = []
    if target in PERSONAL_TARGETS:
        chats.append(owner_chat(tenant))
    if target in GROUP_TARGETS:
        chats.append(_clean(tenant.telegram_group_id if group_id is None else group_id))
    chats = [chat for chat in dict.fromkeys(chats) if chat]
    if not chats:
        return []
    blocked = platform_admin_chats()
    return [chat for chat in chats if chat not in blocked]


def shops_sharing_group(tenant) -> list[str]:
    """Names of the owner's other shops whose reports go to this shop's group too."""
    group = _clean(tenant.telegram_group_id)
    if not group:
        return []
    others = Tenant.objects.filter(owner_id=tenant.owner_id, is_active=True).exclude(pk=tenant.pk)
    return sorted(
        other.name for other in others.only("name", "telegram_group_id") if _clean(other.telegram_group_id) == group
    )
