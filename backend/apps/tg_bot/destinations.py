"""Which Telegram chats a shop may point the official bot at."""

import re

# Group, supergroup and channel IDs are negative; a positive ID is somebody's
# private chat. A public channel or supergroup may also be named as @username.
_GROUP_DESTINATION = re.compile(r"-[1-9][0-9]{0,19}|@[A-Za-z][A-Za-z0-9_]{4,31}")
_MARKDOWN_SPECIALS = re.compile(r"([_*`\[])")

GROUP_DESTINATION_ERROR = (
    "Telegram manzilini guruh yoki kanal IDsi (masalan: -1001234567890) yoki @kanal_nomi "
    "shaklida kiriting. Shaxsiy chat IDsi qabul qilinmaydi."
)
ADMIN_DESTINATION_ERROR = (
    "Bu Telegram manzili platforma administratoriga tegishli. Do'kon xabarlari unga yuborilmaydi: "
    "do'koningizning o'z guruhi yoki kanali IDsini kiriting."
)


def is_group_destination(value) -> bool:
    """True only for a group/channel ID or a public @username."""
    return isinstance(value, str) and _GROUP_DESTINATION.fullmatch(value.strip()) is not None


def escape_markdown(text) -> str:
    """Make user-written text inert inside a legacy-Markdown bot message."""
    return _MARKDOWN_SPECIALS.sub(r"\\\1", str(text))
