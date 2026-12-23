"""Discounts at the till (F-03): per line and per receipt, as a percent or an amount.

How a discount is counted
-------------------------
* A line's price base is quantity × price rounded to the tiyin, where calculate_line
  starts. A line discount comes off that base: a percent of it, or an amount for the
  whole line.
* A receipt discount comes off the sum of the bases left after the line discounts. It
  is shared among the lines in proportion to them, tiyin by tiyin (largest remainder,
  ties to the line with the smaller variant id), so the shares add up exactly.
* VAT is worked out from what is left, as for any line (calculate_amount). So
  SaleItem.total_price, net_amount and tax_amount hold the discounted money, and
  everything built on them (sale totals, debt, refunds of voided goods, dashboard,
  reports, Z-report) counts the discount without knowing about it.
* SaleItem.unit_price stays the price the line was sold at before the discount.

Where it is kept
----------------
Sale and SaleItem are copied to the offline desktop app (desktop_sync LABELS). Their
columns are part of the schema signature installed desktops compare, and rows of a
separate table would point at local ids that the desktop's next snapshot replaces. So
the discount lives in the JSON the rows already carry and the snapshot copies:
Sale.receipt_snapshot["discount"] for the receipt and SaleItem.product_snapshot
["discount"] for each line, money as strings. A sale without a discount has neither.

Who may give one
----------------
Only with `sales.give_discount`, and at most the shop's PosSettings.max_discount_percent
on any one line (its own discount and its share of the receipt's together). The shop
owner has no limit. The desktop register reads the limit the cloud last sent it
(``pos_policy`` in its local state). A desktop sale replayed in the cloud already
happened at the till, so the cloud records it as it was.
"""

from dataclasses import dataclass
from decimal import ROUND_CEILING, Decimal

from django.conf import settings
from django.db.models import DecimalField
from django.db.models.fields.json import KT
from django.db.models.functions import Cast

from apps.core.formatting import format_usd
from apps.sales.taxes import CENT, calculate_amount, money

PERCENT, AMOUNT = "percent", "amount"
KINDS = (PERCENT, AMOUNT)
PERMISSION = "sales.give_discount"
DEFAULT_MAX_PERCENT = Decimal("10.00")
HUNDRED = Decimal("100")
# Percents are compared exactly; this only absorbs the last of 28 digits when an
# amount is turned into a percent.
LIMIT_SLACK = Decimal("0.000001")


class DiscountError(Exception):
    pass


def max_discount_percent(tenant) -> Decimal:
    """The most any one line may be discounted by someone other than the owner."""
    if getattr(settings, "DESKTOP_MODE", False):
        from apps.desktop_sync.local import get_state

        value = (get_state("pos_policy") or {}).get("max_discount_percent")
        try:
            value = Decimal(str(value))
        except (ArithmeticError, ValueError, TypeError):
            return DEFAULT_MAX_PERCENT
        return value if value.is_finite() and Decimal("0") <= value <= HUNDRED else DEFAULT_MAX_PERCENT
    from apps.sales.models import PosSettings

    row = PosSettings.objects.filter(tenant=tenant).only("max_discount_percent").first()
    return row.max_discount_percent if row else DEFAULT_MAX_PERCENT


def pos_policy(tenant) -> dict:
    """What the desktop register needs offline: the discount limit, the promotions (F-11), the
    extra barcodes and scale PLUs of the product cards (F-28, F-07) and the low-stock minimums."""
    from apps.catalog.services import card_service
    from apps.inventory.services import minimum_service
    from apps.sales.promotions import policy_rules

    return {
        "max_discount_percent": str(max_discount_percent(tenant)),
        "promotions": policy_rules(tenant),
        **card_service.policy(tenant),
        **minimum_service.policy(tenant),
    }


def canonical(discount):
    """The request's discount as it enters the sale's idempotency fingerprint."""
    if not discount:
        return None
    return {"kind": discount["kind"], "value": str(Decimal(str(discount["value"])).normalize())}


def _cents(value: Decimal) -> int:
    return int((money(value) / CENT).to_integral_value())


def _from_cents(value: int) -> Decimal:
    return (Decimal(value) * CENT).quantize(CENT)


def _fmt(value: Decimal) -> str:
    text = f"{value.quantize(CENT):,.2f}".replace(",", " ")
    return text[:-3] if text.endswith(".00") else text


def in_currency(value: Decimal, currency: str) -> str:
    """The receipt's money as its cashier reads it: "$1,250.00" or "12 500 so‘m"."""
    return format_usd(value) if currency == "USD" else f"{_fmt(value)} so‘m"


def _percent(value: Decimal, rounding=None) -> str:
    return f"{value.quantize(CENT, rounding=rounding).normalize():f}"


@dataclass
class LinePlan:
    key: int
    label: str
    base: Decimal
    request: dict | None = None
    line_cut: Decimal = Decimal("0.00")
    receipt_cut: Decimal = Decimal("0.00")
    fraction: Decimal = Decimal("0")

    @property
    def final(self) -> Decimal:
        return self.base - self.line_cut - self.receipt_cut


@dataclass
class DiscountPlan:
    lines: list
    receipt: dict | None = None
    receipt_cut: Decimal = Decimal("0.00")
    receipt_fraction: Decimal = Decimal("0")

    @property
    def any(self) -> bool:
        return any(line.line_cut or line.receipt_cut for line in self.lines)

    def by_key(self):
        return {line.key: line for line in self.lines}


def _cut(kind, value, base, *, what, currency):
    value = Decimal(str(value))
    if kind not in KINDS or not value.is_finite() or value <= 0:
        raise DiscountError("Chegirma foiz yoki summa bo‘lib, 0 dan katta bo‘lishi kerak.")
    if kind == PERCENT:
        if value >= HUNDRED:
            raise DiscountError("Chegirma foizi 100 dan kichik bo‘lishi kerak.")
        cut = money(base * value / HUNDRED)
    else:
        cut = money(value)
    if cut <= 0:
        raise DiscountError(f"{what} uchun chegirma {'$0.00 ga' if currency == 'USD' else '0 so‘mga'} yaxlitlandi: kattaroq qiymat kiriting.")
    if cut >= base:
        raise DiscountError(f"{what} uchun chegirma summadan kam bo‘lishi kerak ({in_currency(base, currency)}).")
    return cut


def plan_discounts(lines, receipt=None, currency="UZS") -> DiscountPlan:
    """Work out each line's discount.

    ``lines`` are ``(key, label, base, request)`` in any order; ``base`` is the line's
    quantity × price rounded to the tiyin, less what promotions took off it (F-11), and
    ``request`` its own ``{"kind", "value"}`` or None. ``receipt`` is the receipt's request
    or None. ``currency`` is what the messages name the money in.
    """
    plans = sorted(
        (LinePlan(key=key, label=label, base=money(base), request=request) for key, label, base, request in lines),
        key=lambda line: line.key,
    )
    for line in plans:
        if line.request:
            line.line_cut = _cut(line.request["kind"], line.request["value"], line.base, what=f"«{line.label}»", currency=currency)
            line.fraction = line.line_cut / line.base if line.request["kind"] == AMOUNT else (
                Decimal(str(line.request["value"])) / HUNDRED
            )
    plan = DiscountPlan(lines=plans, receipt=receipt)
    if not receipt:
        return plan
    remaining = [line.base - line.line_cut for line in plans]
    total = sum(remaining, Decimal("0.00"))
    plan.receipt_cut = _cut(receipt["kind"], receipt["value"], total, what="Chek", currency=currency)
    plan.receipt_fraction = (
        Decimal(str(receipt["value"])) / HUNDRED if receipt["kind"] == PERCENT else plan.receipt_cut / total
    )
    # Share the receipt discount tiyin by tiyin: floor of each exact share, then one
    # more tiyin to the largest remainders (ties to the earlier line).
    cut, whole = _cents(plan.receipt_cut), _cents(total)
    exact = [cut * _cents(value) for value in remaining]
    shares = [value // whole for value in exact]
    order = sorted(range(len(plans)), key=lambda index: (-(exact[index] % whole), index))
    for index in order[: cut - sum(shares)]:
        shares[index] += 1
    for line, share, left in zip(plans, shares, remaining, strict=True):
        line.receipt_cut = _from_cents(share)
        # A line a promotion made free has nothing to share and takes nothing (F-11).
        if left and left - line.receipt_cut < CENT:
            raise DiscountError(f"Chek chegirmasidan keyin «{line.label}» qatorida pul qolmaydi: chegirmani kamaytiring.")
    return plan


def check_limit(plan: DiscountPlan, limit: Decimal):
    """Refuse a line whose own discount and receipt share together pass ``limit`` percent."""
    for line in plan.lines:
        combined = (1 - (1 - line.fraction) * (1 - plan.receipt_fraction)) * HUNDRED
        if combined > limit + LIMIT_SLACK:
            # Rounded up, so a line just over the limit never reads as equal to it.
            raise DiscountError(
                f"Chegirma chegarasi {_percent(limit)}%: «{line.label}» uchun jami chegirma "
                f"{_percent(combined, ROUND_CEILING)}% bo‘lib qoladi. Kattaroq chegirmani do‘kon egasi beradi."
            )


def line_money(line: LinePlan, tax):
    """(net, tax, total) after the discount, and the discount in the money the customer pays.

    Savings are told apart at the total, so a shop whose prices exclude VAT sees the VAT
    that came off too. ``tax`` holds the shop's is_vat_payer, vat_rate and
    price_includes_vat."""
    full = calculate_amount(line.base, **tax)[2]
    after_line = calculate_amount(line.base - line.line_cut, **tax)[2]
    net, vat, total = calculate_amount(line.final, **tax)
    return (net, vat, total), {"line": full - after_line, "receipt": after_line - total, "amount": full - total}


def line_snapshot(line: LinePlan, saved: dict) -> dict | None:
    if not saved["amount"]:
        return None
    request = line.request or {}
    return {
        "version": 1,
        "kind": request.get("kind"),
        "value": str(Decimal(str(request["value"])).quantize(CENT)) if request else None,
        "line": str(saved["line"]),
        "receipt": str(saved["receipt"]),
        "amount": str(saved["amount"]),
    }


def receipt_snapshot(plan: DiscountPlan, saved_lines: list, total_before: Decimal) -> dict | None:
    lines = sum((saved["line"] for saved in saved_lines), Decimal("0.00"))
    receipt = sum((saved["receipt"] for saved in saved_lines), Decimal("0.00"))
    if not lines and not receipt:
        return None
    return {
        "version": 1,
        "kind": plan.receipt["kind"] if plan.receipt else None,
        "value": str(Decimal(str(plan.receipt["value"])).quantize(CENT)) if plan.receipt else None,
        "lines": str(lines),
        "receipt": str(receipt),
        "amount": str(lines + receipt),
        "total_before": str(total_before),
    }


def sale_discount(sale) -> dict | None:
    snapshot = sale.receipt_snapshot if isinstance(sale.receipt_snapshot, dict) else {}
    value = snapshot.get("discount")
    return value if isinstance(value, dict) and value.get("version") == 1 else None


def item_discount(item) -> dict | None:
    snapshot = item.product_snapshot if isinstance(item.product_snapshot, dict) else {}
    value = snapshot.get("discount")
    return value if isinstance(value, dict) and value.get("version") == 1 else None


def sale_discount_amount():
    """What came off a sale (an expression over Sale), NULL without a discount."""
    return Cast(KT("receipt_snapshot__discount__amount"), DecimalField(max_digits=14, decimal_places=2))


def item_discount_amount(prefix=""):
    """What came off a line (an expression over SaleItem, or through ``prefix``)."""
    return Cast(KT(f"{prefix}product_snapshot__discount__amount"), DecimalField(max_digits=14, decimal_places=2))
