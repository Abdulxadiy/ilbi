"""Phone numbers: one stored spelling per number, and a masked form for
API responses that must never expose the full number."""
import re

PHONE_RULE = "Telefon raqamini xalqaro shaklda kiriting, masalan: +998901234567."
_FORMATTING = re.compile(r"[\s()\-]")
_INTERNATIONAL = re.compile(r"\+[1-9][0-9]{7,14}")


def strip_phone_formatting(value: str) -> str:
    """Drop the spaces, dashes and brackets people type; add the "+" an Uzbek number lost."""
    raw = _FORMATTING.sub("", value or "")
    return f"+{raw}" if raw.startswith("998") else raw


def canonical_phone_number(value) -> str | None:
    """The spelling an account is stored under, or None if ``value`` is not a phone number.

    "+998 (90) 123-45-67", "998901234567" and "+998901234567" are one
    account; without this each spelling would create its own.
    """
    if not isinstance(value, str):
        return None
    raw = strip_phone_formatting(value)
    if not _INTERNATIONAL.fullmatch(raw):
        return None
    if raw.startswith("+998") and len(raw) != 13:
        return None
    return raw


def mask_phone_number(phone_number: str) -> str:
    """
    "+998901234567" -> "+998 90 *** ** 67"

    Assumes the Uzbek mobile format stored everywhere in this project:
    "+998" followed by 9 digits. Only the operator code and the last 2
    digits are shown. The caller must never send the raw phone_number to
    the client in this flow — only the output of this function.
    """
    digits = phone_number.lstrip('+')
    if len(digits) != 12:
        return "*** ** **"  # defensive fallback, should not happen
    country, op, last_two = digits[:3], digits[3:5], digits[10:12]
    return f"+{country} {op} *** ** {last_two}"