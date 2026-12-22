"""Bonus points: what a receipt earns, and how a customer spends them (F-10).

How it works
------------
A shop writes tiers (``BonusRule``): a receipt from ``min_total`` to ``max_total`` earns
``percent``. The receipt's own total picks the tier; where several fit, the one that gives
the customer most wins. What is earned is a percent of what the customer **paid with
money** — the part paid with bonus earns nothing, so points never breed points.

Bonus is spent as a part of the payment, beside cash, card and debt
(``payments.BONUS``): the till sends ``payment_parts = {"bonus": "5000", "cash": "15000"}``
and the receipt keeps both. A customer is needed for either side: without one there is
nobody to put the points on.

What the receipt keeps
----------------------
``Sale.receipt_snapshot["bonus"]``::

    {"version": 1, "spent": "5000.00", "earned": "300.00", "percent": "2.00",
     "rule": 4, "rule_name": "Oltin mijoz", "balance_after": "1300.00"}

``spent`` repeats the payment part so a receipt prints from its own JSON alone; ``earned``
is what this receipt added. Editing or deleting a rule afterwards never changes a receipt.

Returns
-------
Money comes back in ``payments.REFUND_ORDER`` — debt, bonus, cash, card — so a returned
receipt first owes less, then gives the points back, and only then opens the drawer. The
points given back are an entry in the ledger (not a SaleRefund row, whose three kinds the
desktop replica reads), and what the receipt earned is taken back in proportion to what
was returned. A customer who has already spent the points keeps what they have: the
reversal never pushes a balance below zero, and the entry says so.

Offline
-------
The balance lives on the server only, so a desktop register rings up a bonus receipt live
(see desktop_sync.middleware) and records nothing itself; a sale queued offline earns its
points when the cloud replays it.
"""

from decimal import Decimal

from django.conf import settings
from django.db import transaction
from django.db.models import DecimalField, OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from apps.sales.taxes import CENT

ZERO = Decimal("0.00")
HUNDRED = Decimal("100")
MONEY = DecimalField(max_digits=14, decimal_places=2)
PERMISSION = "sales.use_bonus"
MANAGE_PERMISSION = "sales.manage_bonus"
MAX_RULES = 20
# A correction the owner may make by hand in one go.
MAX_CORRECTION = Decimal("100000000.00")


class BonusError(Exception):
    pass


def _local():
    """True while this runs inside the offline desktop app, which keeps no balances."""
    return bool(getattr(settings, "DESKTOP_MODE", False))


def money(value) -> Decimal:
    return Decimal(str(value or 0)).quantize(CENT)


# --- Rules ------------------------------------------------------------------------

def active_rules(tenant) -> list:
    """The shop's running tiers, cheapest band first."""
    from apps.sales.models import BonusRule

    if _local():
        return []
    return list(BonusRule.objects.filter(tenant=tenant, is_active=True).order_by("min_total", "pk"))


def rule_for(rules, total: Decimal):
    """The tier a receipt of ``total`` earns by, or None.

    Bands may overlap; the customer gets the best percent, and an equal percent keeps the
    narrower band (the one that starts higher)."""
    total = money(total)
    fitting = [
        rule for rule in rules
        if (rule.min_total is None or total >= rule.min_total) and (rule.max_total is None or total <= rule.max_total)
    ]
    if not fitting:
        return None
    return max(fitting, key=lambda rule: (rule.percent, rule.min_total or ZERO, rule.pk))


def describe(rule) -> str:
    """"50 000 so‘mdan 200 000 so‘mgacha — 2%" as the shop reads it."""
    from apps.core.formatting import format_money

    percent = f"{rule.percent.normalize():f}%"
    low, high = rule.min_total, rule.max_total
    if low and high:
        return f"{format_money(low, 'UZS')} dan {format_money(high, 'UZS')} gacha — {percent}"
    if low:
        return f"{format_money(low, 'UZS')} dan yuqori cheklarga — {percent}"
    if high:
        return f"{format_money(high, 'UZS')} gacha cheklarga — {percent}"
    return f"Har qanday chekka — {percent}"


def earned_for(rules, total: Decimal, spent: Decimal) -> tuple[object, Decimal]:
    """``(rule, amount)``: what a receipt of ``total`` earns when ``spent`` of it was bonus."""
    rule = rule_for(rules, total)
    if rule is None:
        return None, ZERO
    base = money(total) - money(spent)
    if base <= 0:
        return rule, ZERO
    return rule, (base * rule.percent / HUNDRED).quantize(CENT)


# --- Balances ---------------------------------------------------------------------

def account(counterparty, *, lock=False):
    """The customer's bonus row, created empty the first time it is needed."""
    from apps.sales.models import BonusAccount

    rows = BonusAccount.objects.select_for_update() if lock else BonusAccount.objects
    row = rows.filter(counterparty_id=counterparty.pk).first()
    if row is None:
        row, _ = BonusAccount.objects.get_or_create(
            counterparty_id=counterparty.pk, defaults={"tenant_id": counterparty.tenant_id},
        )
        if lock:
            row = BonusAccount.objects.select_for_update().get(pk=row.pk)
    return row


def balance_of(counterparty) -> Decimal:
    from apps.sales.models import BonusAccount

    if counterparty is None or _local():
        return ZERO
    row = BonusAccount.objects.filter(counterparty_id=counterparty.pk).first()
    return row.balance if row else ZERO


def spendable(counterparty, total: Decimal, tenant=None) -> Decimal:
    """The most bonus a receipt of ``total`` may take from this customer."""
    from apps.sales.services.pos_settings_service import pos_settings

    balance = balance_of(counterparty)
    if balance <= 0:
        return ZERO
    percent = pos_settings(tenant or counterparty.tenant).bonus_max_spend_percent
    cap = (money(total) * percent / HUNDRED).quantize(CENT)
    return min(balance, cap)


@transaction.atomic
def record(counterparty, *, kind, amount: Decimal, credit=None, sale=None, rule=None, percent=None, note="", actor=None):
    """One ledger entry, with the balance it leaves behind. ``amount`` is always positive.

    The kind says which way it goes; ``credit`` overrides that for a correction by hand,
    which may go either way. Returns the entry, or None when there is nothing to record. A
    take-back never pushes the balance below zero: it takes what is there and says so in
    its note."""
    from apps.sales.models import BonusEntry

    amount = money(amount)
    if amount <= 0 or counterparty is None or _local():
        return None
    row = account(counterparty, lock=True)
    credit = (kind in BonusEntry.CREDIT_KINDS) if credit is None else bool(credit)
    if not credit and amount > row.balance:
        short = amount - row.balance
        amount = row.balance
        note = (note + " " if note else "") + f"({money(short)} ball qoldiqdan oshdi, kechirildi)"
        if amount <= 0:
            return None
    signed = amount if credit else -amount
    row.balance = money(row.balance + signed)
    if kind == BonusEntry.KIND_ACCRUAL:
        row.earned_total = money(row.earned_total + amount)
    elif kind == BonusEntry.KIND_ACCRUAL_REVERSAL:
        row.earned_total = money(max(row.earned_total - amount, ZERO))
    elif kind == BonusEntry.KIND_SPEND:
        row.spent_total = money(row.spent_total + amount)
    elif kind == BonusEntry.KIND_SPEND_RETURN:
        row.spent_total = money(max(row.spent_total - amount, ZERO))
    row.save(update_fields=["balance", "earned_total", "spent_total", "updated_at"])
    return BonusEntry.objects.create(
        tenant_id=counterparty.tenant_id,
        counterparty_id=counterparty.pk,
        kind=kind,
        amount=signed,
        balance_after=row.balance,
        sale=sale,
        receipt_number=getattr(sale, "receipt_number", "") or "",
        rule=rule,
        percent=percent,
        note=(note or "").strip()[:200],
        created_by=actor,
    )


# --- A sale -----------------------------------------------------------------------

def check_spend(counterparty, amount: Decimal, total: Decimal, *, tenant=None):
    """Refuse a bonus part the customer cannot cover, or the shop does not allow."""
    amount = money(amount)
    if amount <= 0:
        return
    if counterparty is None:
        raise BonusError("Bonus bilan to‘lash uchun mijozni tanlang: ballar mijoz kartasida turadi.")
    balance = balance_of(counterparty)
    if amount > balance:
        from apps.core.formatting import format_money

        raise BonusError(
            f"Mijozning bonus qoldig‘i {format_money(balance, 'UZS')}: bundan ko‘p ball ishlatilmaydi."
        )
    allowed = spendable(counterparty, total, tenant)
    if amount > allowed:
        from apps.core.formatting import format_money

        raise BonusError(f"Bu chekda ko‘pi bilan {format_money(allowed, 'UZS')} ball ishlatiladi.")


def apply_to_sale(sale, *, counterparty, spent: Decimal, actor=None) -> dict | None:
    """Take the spent points off the customer's card and put what the receipt earned on it.

    Returns what the receipt keeps as ``receipt_snapshot["bonus"]``, or None when the
    receipt neither spent nor earned anything."""
    from apps.sales.models import BonusEntry

    spent = money(spent)
    if counterparty is None or _local():
        return None
    rules = active_rules(sale.tenant)
    rule, earned = earned_for(rules, sale.total_amount, spent)
    if spent <= 0 and earned <= 0:
        return None
    if spent > 0:
        record(
            counterparty, kind=BonusEntry.KIND_SPEND, amount=spent, sale=sale,
            note=f"Chek {sale.receipt_number}", actor=actor,
        )
    entry = None
    if earned > 0:
        entry = record(
            counterparty, kind=BonusEntry.KIND_ACCRUAL, amount=earned, sale=sale,
            rule=rule, percent=rule.percent, note=f"Chek {sale.receipt_number}", actor=actor,
        )
    snapshot = {
        "version": 1,
        "spent": str(spent),
        "earned": str(earned),
        "balance_after": str(entry.balance_after if entry else balance_of(counterparty)),
    }
    if earned > 0 and rule is not None:
        snapshot["rule"] = rule.pk
        snapshot["rule_name"] = rule.name
        snapshot["percent"] = str(rule.percent)
    return snapshot


def sale_snapshot(sale) -> dict:
    """A receipt's bonus as saved: ``{"spent": Decimal, "earned": Decimal, ...}``."""
    data = sale.receipt_snapshot if isinstance(sale.receipt_snapshot, dict) else {}
    saved = data.get("bonus")
    if not isinstance(saved, dict) or saved.get("version") != 1:
        return {}
    out = {name: money(saved.get(name)) for name in ("spent", "earned", "balance_after")}
    out["rule_name"] = str(saved.get("rule_name") or "")
    out["percent"] = money(saved["percent"]) if saved.get("percent") else None
    return out


def earned_amount(sale) -> Decimal:
    return sale_snapshot(sale).get("earned", ZERO)


def returned_spend(sale) -> Decimal:
    """The points already given back from this receipt."""
    from apps.sales.models import BonusEntry

    if _local():
        return ZERO
    total = BonusEntry.objects.filter(sale_id=sale.pk, kind=BonusEntry.KIND_SPEND_RETURN).aggregate(
        total=Sum("amount"),
    )["total"]
    return money(total)


def returned_spend_expression(prefix=""):
    """The same, as a subquery over the sale being annotated (for reports)."""
    from apps.sales.models import BonusEntry

    return Subquery(
        BonusEntry.objects.filter(sale_id=OuterRef(f"{prefix}pk"), kind=BonusEntry.KIND_SPEND_RETURN)
        .order_by().values("sale_id").annotate(total=Sum("amount")).values("total")[:1],
        output_field=MONEY,
    )


def give_back(sale, amount: Decimal, *, actor=None, reason=""):
    """Points given back from a returned receipt, and the part of the accrual it undoes."""
    from apps.sales.models import BonusEntry, Counterparty

    amount = money(amount)
    if sale.counterparty_id is None or _local():
        return
    counterparty = Counterparty.objects.filter(pk=sale.counterparty_id).first()
    if counterparty is None:
        return
    note = f"Chek {sale.receipt_number}" + (f": {reason}" if reason else "")
    if amount > 0:
        record(
            counterparty, kind=BonusEntry.KIND_SPEND_RETURN, amount=amount, sale=sale, note=note, actor=actor,
        )


def reverse_accrual(sale, refunded: Decimal, *, actor=None, reason=""):
    """Take back the share of the earned points that belongs to the goods returned."""
    from apps.sales.models import BonusEntry, Counterparty

    if sale.counterparty_id is None or _local():
        return
    earned = earned_amount(sale)
    if earned <= 0 or sale.total_amount <= 0:
        return
    taken = BonusEntry.objects.filter(sale_id=sale.pk, kind=BonusEntry.KIND_ACCRUAL_REVERSAL).aggregate(
        total=Sum("amount"),
    )["total"]
    already = money(-money(taken))
    share = (earned * money(refunded) / money(sale.total_amount)).quantize(CENT)
    amount = min(money(share), money(earned - already))
    if amount <= 0:
        return
    counterparty = Counterparty.objects.filter(pk=sale.counterparty_id).first()
    if counterparty is None:
        return
    record(
        counterparty, kind=BonusEntry.KIND_ACCRUAL_REVERSAL, amount=amount, sale=sale,
        note=f"Chek {sale.receipt_number}" + (f": {reason}" if reason else ""), actor=actor,
    )


# --- The till and the reports ------------------------------------------------------

def till_state(tenant, counterparty=None, total=None) -> dict:
    """What the till shows about bonus: the running tiers, and this customer's card."""
    rules = active_rules(tenant)
    state = {
        "rules": [{"id": rule.pk, "name": rule.name, "percent": str(rule.percent), "text": describe(rule)} for rule in rules],
        "rules_running": len(rules),
    }
    if counterparty is not None:
        balance = balance_of(counterparty)
        state["counterparty"] = counterparty.pk
        state["name"] = counterparty.name
        state["phone_number"] = counterparty.phone_number
        state["balance"] = str(balance)
        if total is not None:
            rule, earned = earned_for(rules, total, ZERO)
            state["spendable"] = str(spendable(counterparty, total, tenant))
            state["earns"] = str(earned)
            state["earns_percent"] = str(rule.percent) if rule else None
            state["earns_rule"] = rule.name if rule else None
    return state


def statement(tenant, counterparty, limit=200) -> list:
    """A customer's card: the entries, newest first."""
    from apps.sales.models import BonusEntry

    rows = BonusEntry.objects.filter(tenant=tenant, counterparty_id=counterparty.pk).select_related("rule")[:limit]
    return [
        {
            "id": row.pk, "kind": row.kind, "kind_display": row.get_kind_display(), "amount": row.amount,
            "balance_after": row.balance_after, "receipt_number": row.receipt_number, "sale": row.sale_id,
            "rule_name": row.rule.name if row.rule else "", "percent": row.percent, "note": row.note,
            "created_at": row.created_at,
        }
        for row in rows
    ]


def report_rows(tenant, *, since=None, until=None, query="", limit=500) -> list:
    """The shop's bonus report: every customer with points, what they earned, spent and have left."""
    from apps.sales.models import BonusAccount, BonusEntry

    if _local():
        return []
    window = Q()
    if since is not None:
        window &= Q(counterparty__bonus_entries__created_at__gte=since)
    if until is not None:
        window &= Q(counterparty__bonus_entries__created_at__lte=until)
    rows = BonusAccount.objects.filter(tenant=tenant).select_related("counterparty")
    if query:
        rows = rows.filter(
            Q(counterparty__name__icontains=query)
            | Q(counterparty__phone_number__icontains=query)
            | Q(counterparty__phone_number_2__icontains=query)
        )
    credited = Q(counterparty__bonus_entries__kind=BonusEntry.KIND_ACCRUAL) & window
    spent = Q(counterparty__bonus_entries__kind=BonusEntry.KIND_SPEND) & window
    rows = rows.annotate(
        period_earned=Coalesce(Sum("counterparty__bonus_entries__amount", filter=credited), Value(ZERO), output_field=MONEY),
        period_spent=Coalesce(Sum("counterparty__bonus_entries__amount", filter=spent), Value(ZERO), output_field=MONEY),
    ).order_by("-balance", "counterparty__name")[:limit]
    return [
        {
            "counterparty": row.counterparty_id,
            "name": row.counterparty.name,
            "phone_number": row.counterparty.phone_number,
            "balance": row.balance,
            "earned": row.earned_total,
            "spent": row.spent_total,
            "period_earned": money(row.period_earned),
            # Spending entries are negative in the ledger; the report shows what was used.
            "period_spent": money(-money(row.period_spent)),
            "updated_at": row.updated_at,
        }
        for row in rows
    ]


def report_totals(rows) -> dict:
    return {
        "customers": len(rows),
        "balance": sum((row["balance"] for row in rows), ZERO),
        "period_earned": sum((row["period_earned"] for row in rows), ZERO),
        "period_spent": sum((row["period_spent"] for row in rows), ZERO),
    }
