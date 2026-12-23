"""How a receipt was paid (F-04): one kind, or a mix of cash, card, debt and bonus.

Where it is kept
----------------
Sale and SaleRefund are copied to the offline desktop app (desktop_sync LABELS), so
their columns stay as they are. A receipt paid one way keeps that kind in
Sale.payment_type, as always. A receipt split between kinds has payment_type "mixed"
and its parts in Sale.receipt_snapshot["payment"]:

    {"version": 1, "parts": {"cash": "50000.00", "card": "30000.00", "debt": "20000.00"}}

Only parts above zero are kept, and they add up to total_amount exactly. A request
whose parts leave a single kind is saved as that kind, so "mixed" always means two
kinds or more.

Bonus points
------------
Bonus (F-10, apps.sales.bonus) is a part like the others, but never a payment_type of
its own: a receipt with a bonus part always stays "mixed", even when bonus covers all of
it, so Sale.payment_type keeps the three values every installed desktop knows. KINDS is
therefore still cash, card and debt — the money a shop counts — and PART_KINDS adds
bonus for the parts of a receipt.

Returns
-------
Money given back for goods returned from a mixed receipt comes off its debt part
first (the customer owes less), then its bonus (the points go back on the card), then
its cash, then its card. Cash, card and debt are each a SaleRefund row of its own, so
every refund still has one of the three kinds the desktop replica reads, and the
Z-report, the customer's debt and the drawer count it as before; the bonus part is an
entry in the bonus ledger instead.

Reports
-------
``part_amount(kind)`` is what a receipt took in a kind when it was sold: the Z-report
counts sales so and refunds apart. ``paid_share(kind, value)`` splits money still in
effect after returns by what is left of each part, so the parts of a report always add
up to its sales.
"""

from decimal import Decimal, InvalidOperation

from django.db.models import Case, DecimalField, F, OuterRef, Q, Subquery, Sum, Value, When
from django.db.models.fields.json import KeyTextTransform, KeyTransform
from django.db.models.functions import Cast, Coalesce, NullIf

from apps.sales.discounts import in_currency
from apps.sales.taxes import CENT

CASH, CARD, DEBT, MIXED = "cash", "card", "debt", "mixed"
BONUS = "bonus"
# The money a shop counts, and the only values Sale.payment_type takes beside "mixed".
KINDS = (CASH, CARD, DEBT)
# The parts a receipt may be split between: bonus points are paid with, but are not money.
PART_KINDS = (*KINDS, BONUS)
LABELS = {CASH: "Naqd", CARD: "Karta", DEBT: "Nasiya", BONUS: "Bonus", MIXED: "Aralash"}
# A return takes back what the customer still owes, then the points, before any money
# is handed out.
REFUND_ORDER = (DEBT, BONUS, CASH, CARD)
ZERO = Decimal("0.00")
MONEY = DecimalField(max_digits=14, decimal_places=2)


class PaymentError(Exception):
    pass


def _fmt(value: Decimal) -> str:
    text = f"{Decimal(value).quantize(CENT):,.2f}".replace(",", " ")
    return text[:-3] if text.endswith(".00") else text


def parse_parts(value) -> dict:
    """The request's parts as ``{kind: Decimal}``, in PART_KINDS order, without zeros."""
    if not isinstance(value, dict) or not value:
        raise PaymentError("Aralash to‘lovda naqd, karta, nasiya yoki bonus summasi kiritilishi kerak.")
    unknown = sorted(set(value) - set(PART_KINDS))
    if unknown:
        raise PaymentError(f"Noma’lum to‘lov turi: {', '.join(map(str, unknown))}.")
    parts = {}
    for kind in PART_KINDS:
        if kind not in value or value[kind] in (None, ""):
            continue
        try:
            amount = Decimal(str(value[kind]))
        except (InvalidOperation, ValueError, TypeError) as exc:
            raise PaymentError(f"{LABELS[kind]} summasi son bo‘lishi kerak.") from exc
        if not amount.is_finite() or amount < 0:
            raise PaymentError(f"{LABELS[kind]} summasi manfiy bo‘lmaydi.")
        if amount != amount.quantize(CENT):
            raise PaymentError(f"{LABELS[kind]} summasi tiyingacha (ko‘pi bilan 2 xona) yoziladi.")
        if amount:
            parts[kind] = amount.quantize(CENT)
    if not parts:
        raise PaymentError("Aralash to‘lovda kamida bitta summa 0 dan katta bo‘lishi kerak.")
    return parts


def canonical(parts: dict) -> dict:
    """The parts as they enter a sale's idempotency fingerprint."""
    return {kind: str(amount.normalize()) for kind, amount in parts.items()}


def check_total(parts: dict, total: Decimal, currency: str = "UZS"):
    paid = sum(parts.values(), ZERO)
    if paid != total:
        raise PaymentError(
            f"To‘lov qismlari jami {in_currency(paid, currency)}, chek esa {in_currency(total, currency)}: "
            "ular teng bo‘lishi kerak."
        )


def snapshot(parts: dict) -> dict:
    return {"version": 1, "parts": {kind: str(parts[kind]) for kind in PART_KINDS if parts.get(kind)}}


def stored_parts(sale) -> dict | None:
    """A mixed sale's parts as saved, or None for any other sale."""
    if sale.payment_type != MIXED:
        return None
    data = sale.receipt_snapshot if isinstance(sale.receipt_snapshot, dict) else {}
    payment = data.get("payment")
    if not isinstance(payment, dict) or payment.get("version") != 1 or not isinstance(payment.get("parts"), dict):
        return None
    parts = {}
    for kind in PART_KINDS:
        try:
            amount = Decimal(str(payment["parts"].get(kind) or 0))
        except (InvalidOperation, ValueError, TypeError):
            amount = ZERO
        if amount > 0:
            parts[kind] = amount
    return parts


def sale_parts(sale) -> dict:
    """What the sale took in each kind when it was sold, ``{kind: Decimal}``."""
    parts = stored_parts(sale)
    if parts is not None:
        return parts
    # A mixed row without readable parts would be a bug; its money is shown as cash
    # rather than lost.
    kind = sale.payment_type if sale.payment_type in KINDS else CASH
    return {kind: sale.total_amount}


def refunded_parts(sale) -> dict:
    """What has already been given back from this receipt, by kind.

    Cash, card and debt are SaleRefund rows; the points given back are in the bonus
    ledger (apps.sales.bonus), which keeps SaleRefund to the three kinds the desktop
    replica reads."""
    from apps.sales import bonus
    from apps.sales.models.sale_model import SaleRefund

    rows = SaleRefund.objects.filter(sale_id=sale.pk).order_by().values("payment_type").annotate(total=Sum("amount"))
    parts = {row["payment_type"]: row["total"] or ZERO for row in rows}
    given_back = bonus.returned_spend(sale)
    if given_back:
        parts[BONUS] = given_back
    return parts


def remaining_parts(sale) -> dict:
    """What is left of each part after the returns so far."""
    refunded = refunded_parts(sale)
    return {kind: max(amount - refunded.get(kind, ZERO), ZERO) for kind, amount in sale_parts(sale).items()}


def plan_refund(sale, amount: Decimal) -> list:
    """``[(kind, amount), ...]`` for money given back from ``sale``."""
    if sale.payment_type != MIXED:
        return [(sale.payment_type, amount)]
    left = remaining_parts(sale)
    plan = []
    for kind in REFUND_ORDER:
        take = min(left.get(kind, ZERO), amount)
        if take > 0:
            plan.append([kind, take])
            amount -= take
    if amount > 0:
        # Only reachable if the parts and the refunds drifted apart; the money still
        # leaves the drawer instead of vanishing.
        for entry in plan:
            if entry[0] == CASH:
                entry[1] += amount
                break
        else:
            plan.append([CASH, amount])
    return [tuple(entry) for entry in plan]


def label(sale) -> str:
    """"Naqd", or "Aralash: naqd 50 000, karta 30 000" for a mixed receipt.

    A receipt paid with bonus alone is stored as "mixed" (payment_type keeps the three
    kinds the desktop knows), so it is named after its one part: "Bonus"."""
    if sale.payment_type != MIXED:
        return LABELS.get(sale.payment_type, sale.payment_type)
    parts = sale_parts(sale)
    if list(parts) == [BONUS]:
        return LABELS[BONUS]
    return "Aralash: " + ", ".join(
        f"{LABELS[kind].lower()} {_fmt(parts[kind])}" for kind in PART_KINDS if kind in parts
    )


def parts_text(parts: dict) -> dict:
    return {kind: str(parts[kind]) for kind in PART_KINDS if kind in parts}


def has_debt(sale) -> bool:
    return sale_parts(sale).get(DEBT, ZERO) > 0


# --- Expressions for reports ------------------------------------------------------

def _refunded(kind, prefix):
    """What has been given back in ``kind``, as a subquery over the sale being annotated."""
    if kind == BONUS:
        from apps.sales import bonus

        return bonus.returned_spend_expression(prefix)
    from apps.sales.models.sale_model import SaleRefund

    return Subquery(
        SaleRefund.objects.filter(sale_id=OuterRef(f"{prefix}pk"), payment_type=kind)
        .order_by().values("sale_id").annotate(total=Sum("amount")).values("total")[:1],
        output_field=MONEY,
    )


def _stored_part(kind, prefix):
    # KT() cannot follow a relation, so the keys are taken one by one.
    text = KeyTextTransform(kind, KeyTransform("parts", KeyTransform("payment", f"{prefix}receipt_snapshot")))
    return Coalesce(Cast(text, MONEY), Value(ZERO), output_field=MONEY)


def part_amount(kind, prefix=""):
    """What a sale took in ``kind`` when it was sold (over Sale, or through ``prefix``)."""
    return Case(
        When(**{f"{prefix}payment_type": kind}, then=F(f"{prefix}total_amount")),
        When(**{f"{prefix}payment_type": MIXED}, then=_stored_part(kind, prefix)),
        default=Value(ZERO),
        output_field=MONEY,
    )


def has_part(kind, prefix=""):
    """Sales that took some money in ``kind``."""
    return Q(**{f"{prefix}payment_type": kind}) | Q(
        **{f"{prefix}payment_type": MIXED, f"{prefix}receipt_snapshot__payment__parts__has_key": kind}
    )


def paid_share(kind, value, prefix="", output_field=MONEY):
    """The share of ``value`` paid in ``kind``.

    ``value`` is money of a sale still in effect after returns (the sale's own, or one
    of its lines through ``prefix="sale__"``), or a quantity with its ``output_field``.
    A sale paid one way gives all of it or nothing; a mixed one shares it by what is
    left of each part."""
    left = _stored_part(kind, prefix) - Coalesce(_refunded(kind, prefix), Value(ZERO), output_field=MONEY)
    net = NullIf(F(f"{prefix}total_amount") - F(f"{prefix}refunded_amount"), Value(ZERO))
    return Case(
        When(**{f"{prefix}payment_type": kind}, then=value),
        When(**{f"{prefix}payment_type": MIXED}, then=Coalesce(
            value * left / net, Value(ZERO), output_field=output_field,
        )),
        default=Value(ZERO),
        output_field=output_field,
    )
