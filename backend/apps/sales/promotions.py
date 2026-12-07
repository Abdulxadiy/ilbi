"""Till promotions (F-11): what a cart gets from the shop's running promotions.

How a promotion is counted
--------------------------
* A line's base is quantity × price rounded to the tiyin, as for discounts.
* Gift promotions ("buy N of X, get M of Y free") go first, oldest first. Each takes
  units from what earlier gift promotions left of the cart: N of X for every M of Y it
  makes free (X and Y may be the same product: then every N + M units give M free).
  The free units come off Y's line at its price; a customer who takes fewer gift
  units than allowed gets those free and the till suggests the rest.
* Percent promotions come off what the gifts left of each line. A line takes the
  largest percent of the running promotions it falls under (ties to the older one),
  never two. A promotion with a minimum counts the cart's bases before any promotion.
* Discounts (apps.sales.discounts) then come off what the promotions left, so a
  cashier's discount and its limit count from the promotion price. Promotions need no
  permission: they are the shop's own rule.
* Partner (wholesale) and B2B receipts get no promotions.

What the register sends
-----------------------
The till asks ``sales/pos-promotions/quote/`` what the cart gets and sends that back with
the sale as ``promotions`` (the claim). The server works the promotions out again and
refuses the sale when they differ (a promotion started, ended or changed meanwhile), so
a receipt always carries what the cashier showed. A desktop sale replayed in the cloud
already happened at the till: the cloud records its claim as it was. A sale without
``promotions`` (an older app) gets none.

Where it is kept
----------------
Promotion rows live on the server; the desktop register gets the running and coming ones
in ``pos_policy``. A receipt keeps what it got as discounts do, in JSON the replicated rows
already carry: SaleItem.product_snapshot["promotion"] and Sale.receipt_snapshot
["promotion"], money as strings. ``off`` is what came off the line's base (the price terms
the receipt lines use); ``amount`` is what the customer did not pay (with VAT, for a shop
whose prices exclude it), which the reports add up.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_CEILING, Decimal, InvalidOperation

from django.conf import settings
from django.db.models import DecimalField
from django.db.models.fields.json import KT
from django.db.models.functions import Cast

from apps.core import event_clock
from apps.sales.taxes import CENT, calculate_amount, money

GIFT, PERCENT = "gift", "percent"
KINDS = (GIFT, PERCENT)
SCOPE_ALL, SCOPE_CATEGORY, SCOPE_PRODUCTS = "all", "category", "products"
PERMISSION = "sales.manage_promotions"
HUNDRED = Decimal("100")
QUANTITY = Decimal("0.001")
# The desktop register gets the promotions running now and those starting within this many days.
POLICY_AHEAD_DAYS = 31
MAX_RUNNING = 200
MAX_PRODUCTS = 500


class PromotionError(Exception):
    pass


class PromotionsChanged(PromotionError):
    """The cart's promotions are not what the till showed; ``quote`` is what they are now."""

    def __init__(self, message, quote):
        super().__init__(message)
        self.quote = quote


def _fmt(value: Decimal) -> str:
    text = f"{money(value):,.2f}".replace(",", " ")
    return text[:-3] if text.endswith(".00") else text


def _qty(value: Decimal) -> str:
    text = f"{Decimal(value).quantize(QUANTITY).normalize():f}"
    return text


def _percent(value: Decimal) -> str:
    return f"{Decimal(value).quantize(CENT).normalize():f}"


@dataclass(frozen=True)
class Rule:
    id: int
    name: str
    kind: str
    starts_on: date | None = None
    ends_on: date | None = None
    buy_variant: int | None = None
    buy_quantity: int | None = None
    gift_variant: int | None = None
    gift_quantity: int | None = None
    times: int | None = None
    percent: Decimal | None = None
    scope: str = SCOPE_ALL
    categories: frozenset = frozenset()
    variants: frozenset = frozenset()
    min_total: Decimal | None = None

    def runs_on(self, day: date) -> bool:
        return (self.starts_on is None or self.starts_on <= day) and (self.ends_on is None or day <= self.ends_on)

    def covers(self, line) -> bool:
        if self.scope == SCOPE_ALL:
            return True
        if self.scope == SCOPE_CATEGORY:
            return line.category is not None and line.category in self.categories
        return line.key in self.variants


def rule_from_row(row) -> Rule:
    """A Promotion row as the planner reads it; a category scope takes its subcategories too."""
    categories = frozenset()
    if row.kind == PERCENT and row.scope == SCOPE_CATEGORY and row.category_id:
        from apps.catalog.models import Category

        categories = frozenset({row.category_id, *Category.objects.filter(parent_id=row.category_id).values_list("pk", flat=True)})
    return Rule(
        id=row.pk, name=row.name, kind=row.kind, starts_on=row.starts_on, ends_on=row.ends_on,
        buy_variant=row.buy_variant_id, buy_quantity=row.buy_quantity, gift_variant=row.gift_variant_id,
        gift_quantity=row.gift_quantity, times=row.times_per_receipt, percent=row.percent, scope=row.scope,
        categories=categories,
        variants=frozenset(row.variants.values_list("pk", flat=True)) if row.kind == PERCENT and row.scope == SCOPE_PRODUCTS else frozenset(),
        min_total=row.min_total,
    )


def rule_dict(rule: Rule) -> dict:
    """A rule as the desktop register keeps it in ``pos_policy``."""
    return {
        "id": rule.id, "name": rule.name, "kind": rule.kind,
        "starts_on": rule.starts_on.isoformat() if rule.starts_on else None,
        "ends_on": rule.ends_on.isoformat() if rule.ends_on else None,
        "buy_variant": rule.buy_variant, "buy_quantity": rule.buy_quantity,
        "gift_variant": rule.gift_variant, "gift_quantity": rule.gift_quantity, "times": rule.times,
        "percent": str(rule.percent) if rule.percent is not None else None, "scope": rule.scope,
        "categories": sorted(rule.categories), "variants": sorted(rule.variants),
        "min_total": str(rule.min_total) if rule.min_total is not None else None,
    }


def rule_from_dict(data: dict) -> Rule | None:
    """A rule the cloud sent; anything malformed is left out rather than guessed."""
    try:
        kind = data["kind"]
        if kind not in KINDS:
            return None

        def day(value):
            return date.fromisoformat(value) if value else None

        def whole(value):
            if value is None:
                return None
            value = int(value)
            return value if value > 0 else None

        def amount(value):
            if value is None:
                return None
            value = Decimal(str(value))
            return value if value.is_finite() else None

        rule = Rule(
            id=int(data["id"]), name=str(data.get("name") or "")[:120], kind=kind,
            starts_on=day(data.get("starts_on")), ends_on=day(data.get("ends_on")),
            buy_variant=whole(data.get("buy_variant")), buy_quantity=whole(data.get("buy_quantity")),
            gift_variant=whole(data.get("gift_variant")), gift_quantity=whole(data.get("gift_quantity")),
            times=whole(data.get("times")), percent=amount(data.get("percent")),
            scope=data.get("scope") or SCOPE_ALL,
            categories=frozenset(int(value) for value in data.get("categories") or []),
            variants=frozenset(int(value) for value in data.get("variants") or []),
            min_total=amount(data.get("min_total")),
        )
    except (KeyError, TypeError, ValueError, InvalidOperation):
        return None
    if kind == GIFT and not (rule.buy_variant and rule.buy_quantity and rule.gift_variant and rule.gift_quantity):
        return None
    if kind == PERCENT and (rule.percent is None or not Decimal("0") < rule.percent < HUNDRED):
        return None
    return rule


def _rows(tenant):
    from apps.sales.models import Promotion

    return Promotion.objects.filter(tenant=tenant, is_active=True).prefetch_related("variants").order_by("pk")


def policy_rules(tenant) -> list:
    """The running promotions and those starting soon, for the desktop register."""
    today = event_clock.localdate()
    ahead = today + timedelta(days=POLICY_AHEAD_DAYS)
    rules = []
    for row in _rows(tenant):
        if (row.ends_on is None or row.ends_on >= today) and (row.starts_on is None or row.starts_on <= ahead):
            rules.append(rule_dict(rule_from_row(row)))
    return rules[:MAX_RUNNING]


def running_rules(tenant, day: date | None = None) -> list[Rule]:
    """The promotions that run on ``day`` (today in the shop's time by default).

    The desktop register reads the ones the cloud last sent it."""
    day = day or event_clock.localdate()
    if getattr(settings, "DESKTOP_MODE", False):
        from apps.desktop_sync.local import get_state

        stored = (get_state("pos_policy") or {}).get("promotions") or []
        rules = [rule_from_dict(data) for data in stored if isinstance(data, dict)]
    else:
        rules = [rule_from_row(row) for row in _rows(tenant)]
    return sorted((rule for rule in rules if rule is not None and rule.runs_on(day)), key=lambda rule: rule.id)


@dataclass
class Line:
    key: int  # variant id
    label: str
    quantity: Decimal
    price: Decimal
    category: int | None = None

    @property
    def base(self) -> Decimal:
        return money(self.quantity * self.price)


@dataclass
class Effect:
    """One promotion on one line."""

    promotion: int
    name: str
    kind: str
    variant: int
    off: Decimal
    free_quantity: Decimal | None = None
    percent: Decimal | None = None


@dataclass
class PromotionPlan:
    effects: list = field(default_factory=list)
    hints: list = field(default_factory=list)

    def off_by_line(self) -> dict:
        result = {}
        for effect in self.effects:
            result[effect.variant] = result.get(effect.variant, Decimal("0.00")) + effect.off
        return result

    def by_line(self) -> dict:
        result = {}
        for effect in self.effects:
            result.setdefault(effect.variant, []).append(effect)
        return result


def plan(rules: list[Rule], lines: list[Line]) -> PromotionPlan:
    """Work out what ``lines`` get from ``rules`` (already the ones that run today)."""
    result = PromotionPlan()
    if not lines:
        return result
    by_key = {line.key: line for line in lines}
    pool = {line.key: line.quantity for line in lines}
    free = {line.key: Decimal("0") for line in lines}

    def give(rule, line, count):
        # Each gift comes off what the line still charges, so several gifts on one line add up to
        # exactly base − (quantity − free) × price.
        before = money((line.quantity - free[line.key]) * line.price)
        free[line.key] += count
        after = money((line.quantity - free[line.key]) * line.price)
        result.effects.append(Effect(rule.id, rule.name, GIFT, line.key, before - after, free_quantity=count))

    for rule in (rule for rule in rules if rule.kind == GIFT):
        buy, gift = by_key.get(rule.buy_variant), by_key.get(rule.gift_variant)
        if buy is None:
            continue
        n, m = Decimal(rule.buy_quantity), Decimal(rule.gift_quantity)
        if rule.buy_variant == rule.gift_variant:
            groups = pool[buy.key] // (n + m)
            if rule.times:
                groups = min(groups, Decimal(rule.times))
            if groups:
                pool[buy.key] -= groups * (n + m)
                give(rule, buy, groups * m)
            capped = rule.times is not None and groups >= rule.times
            if pool[buy.key] >= n and not capped:
                short = n + m - pool[buy.key]
                result.hints.append({
                    "promotion": rule.id, "name": rule.name, "kind": GIFT, "variant": buy.key,
                    "quantity": _qty(short), "add": True,
                    "text": f"«{rule.name}»: «{buy.label}» dan yana {_qty(short)} dona qo‘shilsa, "
                            f"{_qty(m)} donasi sovg‘a bo‘ladi.",
                })
            continue
        groups = pool[buy.key] // n
        if rule.times:
            groups = min(groups, Decimal(rule.times))
        if not groups:
            missing = n - pool[buy.key]
            result.hints.append({
                "promotion": rule.id, "name": rule.name, "kind": GIFT, "variant": buy.key, "quantity": _qty(missing),
                "add": False,
                "text": f"«{rule.name}»: «{buy.label}» dan yana {_qty(missing)} dona olinsa, {_qty(m)} dona sovg‘a beriladi.",
            })
            continue
        allowed = groups * m
        taken = min(pool[gift.key], allowed) if gift is not None else Decimal("0")
        if taken > 0:
            used = (taken / m).to_integral_value(rounding=ROUND_CEILING)  # whole groups the taken gifts need
            pool[buy.key] -= used * n
            pool[gift.key] -= taken
            give(rule, gift, taken)
        if allowed > taken:
            result.hints.append({
                "promotion": rule.id, "name": rule.name, "kind": GIFT, "variant": rule.gift_variant,
                "quantity": _qty(allowed - taken), "add": True,
                "text": f"«{rule.name}»: yana {_qty(allowed - taken)} dona sovg‘a olish mumkin — sovg‘ani savatga qo‘shing.",
            })

    total = sum((line.base for line in lines), Decimal("0.00"))
    percents = [rule for rule in rules if rule.kind == PERCENT]
    for line in sorted(lines, key=lambda line: line.key):
        left = money((line.quantity - free[line.key]) * line.price)
        if left <= CENT:
            continue
        best = None
        for rule in percents:
            if rule.min_total is not None and total < rule.min_total:
                continue
            if rule.covers(line) and (best is None or rule.percent > best.percent):
                best = rule
        if best is None:
            continue
        off = min(money(left * best.percent / HUNDRED), left - CENT)
        if off > 0:
            result.effects.append(Effect(best.id, best.name, PERCENT, line.key, off, percent=best.percent))
    for rule in percents:
        if rule.min_total is not None and total < rule.min_total and any(rule.covers(line) for line in lines):
            result.hints.append({
                "promotion": rule.id, "name": rule.name, "kind": PERCENT,
                "amount": str(money(rule.min_total - total)),
                "text": f"«{rule.name}»: chek {_fmt(rule.min_total)} so‘mdan oshsa, {_percent(rule.percent)}% chegirma "
                        f"(yana {_fmt(rule.min_total - total)} so‘m).",
            })
    return result


def claim_rows(result: PromotionPlan) -> list:
    """The plan as the till sends it back with the sale."""
    return [
        {
            "promotion": effect.promotion, "name": effect.name, "kind": effect.kind, "variant": effect.variant,
            "off": str(effect.off),
            "free_quantity": _qty(effect.free_quantity) if effect.free_quantity is not None else None,
            "percent": _percent(effect.percent) if effect.percent is not None else None,
        }
        for effect in result.effects
    ]


def _canonical_rows(rows) -> list:
    return sorted(
        (
            (
                int(row["promotion"]), int(row["variant"]), str(row["kind"]),
                str(money(row["off"])),
                _qty(Decimal(str(row["free_quantity"]))) if row.get("free_quantity") not in (None, "") else None,
                _percent(Decimal(str(row["percent"]))) if row.get("percent") not in (None, "") else None,
            )
            for row in rows
        ),
        key=lambda row: (row[0], row[1], row[2]),
    )


def canonical(claim) -> list:
    """A claim as it enters the sale's idempotency fingerprint and the comparison."""
    try:
        return [list(row) for row in _canonical_rows(claim or [])]
    except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
        raise PromotionError("Aksiyalar noto‘g‘ri yuborildi: savatni yangilang.") from exc


def from_claim(claim, lines: list[Line]) -> PromotionPlan:
    """What a replayed desktop sale says it got, checked only for shape and bounds."""
    by_key = {line.key: line for line in lines}
    result = PromotionPlan()
    taken = {}
    try:
        for row in claim or []:
            line = by_key.get(int(row["variant"]))
            kind = str(row["kind"])
            off = money(row["off"])
            if line is None or kind not in KINDS or off <= 0:
                raise ValueError
            free_quantity = Decimal(str(row["free_quantity"])) if kind == GIFT else None
            percent = Decimal(str(row["percent"])) if kind == PERCENT else None
            if (free_quantity is not None and not Decimal("0") < free_quantity <= line.quantity) or (
                percent is not None and not Decimal("0") < percent < HUNDRED
            ):
                raise ValueError
            taken[line.key] = taken.get(line.key, Decimal("0.00")) + off
            if taken[line.key] > line.base:
                raise ValueError
            result.effects.append(Effect(
                int(row["promotion"]), str(row.get("name") or "Aksiya")[:120], kind, line.key, off,
                free_quantity=free_quantity, percent=percent,
            ))
    except (KeyError, TypeError, ValueError, InvalidOperation) as exc:
        raise PromotionError("Chekdagi aksiyalar savatga mos kelmadi.") from exc
    return result


def saved_amount(base: Decimal, off: Decimal, tax: dict) -> Decimal:
    """What the customer did not pay because ``off`` came off a line's base."""
    return calculate_amount(base, **tax)[2] - calculate_amount(base - off, **tax)[2]


def line_snapshot(effects: list, amount: Decimal) -> dict | None:
    if not effects:
        return None
    return {
        "version": 1,
        "off": str(sum((effect.off for effect in effects), Decimal("0.00"))),
        "amount": str(amount),
        "items": [
            {
                "id": effect.promotion, "name": effect.name, "kind": effect.kind, "off": str(effect.off),
                "free_quantity": _qty(effect.free_quantity) if effect.free_quantity is not None else None,
                "percent": _percent(effect.percent) if effect.percent is not None else None,
            }
            for effect in effects
        ],
    }


def receipt_snapshot(result: PromotionPlan, amounts: list) -> dict | None:
    """The receipt's promotions: each one's total off and free units, and what the customer saved."""
    if not result.effects:
        return None
    items = {}
    for effect in result.effects:
        item = items.setdefault(effect.promotion, {
            "id": effect.promotion, "name": effect.name, "kind": effect.kind, "off": Decimal("0.00"),
            "free_quantity": Decimal("0") if effect.kind == GIFT else None,
            "percent": _percent(effect.percent) if effect.percent is not None else None,
        })
        item["off"] += effect.off
        if effect.free_quantity is not None:
            item["free_quantity"] += effect.free_quantity
    return {
        "version": 1,
        "amount": str(sum(amounts, Decimal("0.00"))),
        "items": [
            {**item, "off": str(item["off"]),
             "free_quantity": _qty(item["free_quantity"]) if item["free_quantity"] is not None else None}
            for item in sorted(items.values(), key=lambda item: item["id"])
        ],
    }


def sale_promotion(sale) -> dict | None:
    snapshot = sale.receipt_snapshot if isinstance(sale.receipt_snapshot, dict) else {}
    value = snapshot.get("promotion")
    return value if isinstance(value, dict) and value.get("version") == 1 else None


def item_promotion(item) -> dict | None:
    snapshot = item.product_snapshot if isinstance(item.product_snapshot, dict) else {}
    value = snapshot.get("promotion")
    return value if isinstance(value, dict) and value.get("version") == 1 else None


def sale_promotion_amount():
    """What promotions took off a sale (an expression over Sale), NULL without one."""
    return Cast(KT("receipt_snapshot__promotion__amount"), DecimalField(max_digits=14, decimal_places=2))


def item_promotion_amount(prefix=""):
    """What promotions took off a line (an expression over SaleItem, or through ``prefix``)."""
    return Cast(KT(f"{prefix}product_snapshot__promotion__amount"), DecimalField(max_digits=14, decimal_places=2))


def describe(rule: Rule, names: dict | None = None) -> str:
    """The rule in a sentence, for lists and the till."""
    names = names or {}
    if rule.kind == GIFT:
        buy = names.get(rule.buy_variant, "tovar")
        gift = names.get(rule.gift_variant, "tovar")
        text = (
            f"{rule.buy_quantity} + {rule.gift_quantity}: «{buy}»"
            if rule.buy_variant == rule.gift_variant
            else f"«{buy}» dan {rule.buy_quantity} dona olinsa, «{gift}» dan {rule.gift_quantity} dona sovg‘a"
        )
        if rule.buy_variant == rule.gift_variant:
            text += f" — har {rule.buy_quantity + rule.gift_quantity} donadan {rule.gift_quantity} donasi sovg‘a"
        if rule.times:
            text += f", bir chekda {rule.times} martagacha"
        return text
    scope = {SCOPE_ALL: "hamma tovarlarga", SCOPE_CATEGORY: "kategoriyaga", SCOPE_PRODUCTS: "tanlangan tovarlarga"}[rule.scope]
    text = f"{_percent(rule.percent)}% chegirma {scope}"
    if rule.min_total is not None:
        text += f", chek {_fmt(rule.min_total)} so‘mdan oshsa"
    return text


def _tax(tenant) -> dict:
    return {
        "is_vat_payer": tenant.is_vat_payer, "vat_rate": tenant.vat_rate,
        "price_includes_vat": tenant.price_includes_vat,
    }


def quote_payload(plans: dict, lines_by_currency: dict, tenant) -> dict:
    """What the till shows and sends back: each line's promotions, the claim and the hints."""
    tax = _tax(tenant)
    out_lines, claim, hints = [], [], []
    total_off = total_amount = Decimal("0.00")
    for currency, result in plans.items():
        lines = {line.key: line for line in lines_by_currency[currency]}
        for key, effects in sorted(result.by_line().items()):
            line = lines[key]
            off = sum((effect.off for effect in effects), Decimal("0.00"))
            amount = saved_amount(line.base, off, tax)
            free = sum((effect.free_quantity for effect in effects if effect.free_quantity is not None), Decimal("0"))
            out_lines.append({
                "variant": key, "off": str(off), "amount": str(amount), "free_quantity": _qty(free) if free else None,
                "items": line_snapshot(effects, amount)["items"],
            })
            total_off += off
            total_amount += amount
        claim.extend(claim_rows(result))
        hints.extend(result.hints)
    return {"lines": out_lines, "claim": claim, "hints": hints, "off": str(total_off), "amount": str(total_amount)}


def quote(tenant, rows, *, partner=False) -> dict:
    """What a cart gets now. ``rows`` are ``(variant id, quantity, price or None)``; a missing
    price is the catalog's, as the sale takes it."""
    from apps.catalog.models import ProductVariant
    from apps.sales.services.sale_service import variant_label

    if partner or not rows:
        return quote_payload({}, {}, tenant)
    variants = {
        variant.pk: variant
        for variant in ProductVariant.objects.select_related("product__category").filter(
            tenant=tenant, is_active=True, pk__in=[row[0] for row in rows]
        )
    }
    lines = []
    for key, quantity, price in rows:
        variant = variants.get(key)
        # The till sells in UZS only (the sale refuses anything else), so only those lines count.
        if variant is None or variant.currency != "UZS":
            continue
        price = price if price is not None else (variant.price_recommended or variant.price_min)
        if price is None or price <= 0 or quantity <= 0:
            continue
        lines.append(Line(key, variant_label(variant), quantity, price, variant.product.category_id))
    plans = {"UZS": plan(running_rules(tenant), lines)}
    return quote_payload(plans, {"UZS": lines}, tenant)


def till_list(tenant) -> list:
    """The promotions running today, in words, for the till."""
    from apps.catalog.models import ProductVariant
    from apps.sales.services.sale_service import variant_label

    rules = running_rules(tenant)
    ids = {key for rule in rules for key in (rule.buy_variant, rule.gift_variant) if key}
    names = {
        variant.pk: variant_label(variant)
        for variant in ProductVariant.objects.select_related("product").filter(tenant=tenant, pk__in=ids)
    }
    return [{**rule_dict(rule), "text": describe(rule, names)} for rule in rules]
