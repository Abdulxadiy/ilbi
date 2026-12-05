"""Numbers and money in texts the server writes for people.

Notifications, Telegram messages and history details are read next to the web
pages, so they use the notation of ``frontend/ilbi/src/utils/displayFormat.js``:
groups split by a no-break space, a decimal comma, no trailing zeros, and
dollars as on the bank note.

The Z-report text in ``apps.cashbox`` is not written with these helpers: the
web and desktop apps read its amounts back out of the stored message.
"""

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

NBSP = " "


def _decimal(value) -> Decimal:
    try:
        number = Decimal(str(value if value is not None else 0))
    except InvalidOperation:
        return Decimal(0)
    return number if number.is_finite() else Decimal(0)


def format_number(value, places: int = 2) -> str:
    """16576000 -> "16 576 000", Decimal("1250.50") -> "1 250,5"."""
    number = _decimal(value).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    whole, _, fraction = f"{abs(number):,f}".partition(".")
    fraction = fraction.rstrip("0")
    text = whole.replace(",", NBSP) + (f",{fraction}" if fraction else "")
    return f"-{text}" if number < 0 else text


def format_usd(value) -> str:
    """Decimal("1250.5") -> "$1,250.50", -7 -> "-$7.00"."""
    number = _decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    text = f"${abs(number):,.2f}"
    return f"-{text}" if number < 0 else text


def format_money(value, currency: str = "UZS") -> str:
    """An amount with its currency: "16 576 000 UZS" or "$1,250.00"."""
    if currency == "USD":
        return format_usd(value)
    return f"{format_number(value)} {currency or 'UZS'}"


def format_quantity(value, unit: str = "") -> str:
    """Decimal("5.000") with "dona" -> "5 dona", Decimal("1.375") with "kg" -> "1,375 kg"."""
    text = format_number(value, 3)
    return f"{text} {unit}" if unit else text
