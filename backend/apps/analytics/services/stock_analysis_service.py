"""Warehouse analysis (F-09, F-08, F-27): what to order, stock on a past date and
its movements, ABC, out-of-stock days, frozen money and goods that do not sell.

Everything is computed from rows the shop already has: sale lines (by the dashboard's counting
rule, shared with the day-by-day report), stock movements, batches and the stock norms. Past
stock is today's stock walked back through the movements since, so no history is stored.
Sums are grouped by the database; the rows read grow with the products, not with the sales.

One report is one currency: a product's money is in its category's currency, and every sale
holds one currency (the till splits a mixed cart), so a product's sales are all in that currency.
"""

from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal
from statistics import pstdev

from django.db.models import Case, DecimalField, F, Max, Min, Q, Sum, Value, When
from django.db.models.functions import Lower
from django.utils import timezone

from apps.analytics.services.daily_summary_service import (
    CENT,
    CURRENCIES,
    SALE_STATUSES,
    ZERO,
    _local_day,
    counted_lines,
    line_profit,
    line_sales,
    period_bounds,
)
from apps.catalog.models import ProductVariant
from apps.inventory.models import (
    Stock,
    StockBatch,
    StockMovement,
    Supplier,
    WarehouseDocument,
    WarehouseDocumentLine,
)
from apps.inventory.services.stock_norm_service import norms_by_variant, planning_settings
from apps.sales.models import Sale, SaleItem
from apps.sales.quantities import effective_quantity_expression

QTY = Decimal("0.001")
RATE = Decimal("0.0001")
ONE = Decimal("1")
MAX_PERIOD_DAYS = 366
MAX_OOS_DAYS = 92
ABC_WINDOW_DAYS = 30
ABC_WINDOWS = 3
OOS_HISTORY_DAYS = 90
UNSOLD_CHOICES = (30, 60, 90, 180)
A_SHARE = Decimal("0.80")
B_SHARE = Decimal("0.95")
STABLE_CV = Decimal("0.25")
VARIABLE_CV = Decimal("0.50")
NO_SUPPLIER = "Ta’minotchi ko‘rsatilmagan"

DECIMAL = DecimalField(max_digits=20, decimal_places=3)
MONEY = DecimalField(max_digits=20, decimal_places=2)

# Movement types, by the column they land in.
MOVEMENT_COLUMNS = {
    StockMovement.TYPE_KIRIM: "intake",
    StockMovement.TYPE_MIJOZ_QAYTARDI: "customer_returns",
    StockMovement.TYPE_SOTUV: "sold",
    StockMovement.TYPE_SALE_RESTORE: "sold",
    StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH: "supplier_returns",
    StockMovement.TYPE_ISROFGARCHILIK: "write_offs",
    StockMovement.TYPE_TUZATISH: "adjustments",
    StockMovement.TYPE_TENANT_TRANSFER_OUT: "transfers",
    StockMovement.TYPE_TENANT_TRANSFER_IN: "transfers",
    StockMovement.TYPE_TENANT_TRANSFER_RETURN_OUT: "transfers",
    StockMovement.TYPE_TENANT_TRANSFER_RETURN_IN: "transfers",
    # F-12: value moving between a bundle and its components, inside the shop. One column for
    # both directions, so a shop that assembles and takes apart the same goods nets to zero.
    StockMovement.TYPE_BUNDLE_OUT: "bundles",
    StockMovement.TYPE_BUNDLE_IN: "bundles",
}
# How each column reads a movement: +1 counts what came in, -1 what went out ("sold" counts
# sales out and voided sales back in, so it is net sales).
COLUMN_SIGNS = {
    "intake": 1,
    "customer_returns": 1,
    "sold": -1,
    "supplier_returns": -1,
    "write_offs": -1,
    "adjustments": 1,
    "transfers": 1,
    "bundles": 1,
    "other": 1,
}


class StockAnalysisError(Exception):
    pass


# ---------------------------------------------------------------- shared pieces


def _today(today):
    return today or timezone.localdate()


def check_currency(currency):
    if currency not in CURRENCIES:
        raise StockAnalysisError("Valyuta UZS yoki USD bo‘lishi kerak.")
    return currency


def _quantity(value):
    return (value or ZERO).quantize(QTY)


def _money(value):
    return (value or ZERO).quantize(CENT, rounding=ROUND_HALF_UP)


def _estimate(value, currency):
    """A money estimate: whole som (tiyin would claim a precision it does not have), cents for USD."""
    step = CENT if currency == "USD" else ONE
    return (value or ZERO).quantize(step, rounding=ROUND_HALF_UP).quantize(CENT)


def _share(part, whole):
    if not whole:
        return None
    return (Decimal(part) / Decimal(whole)).quantize(RATE)


def _ratio(part, whole, places=QTY):
    if not whole:
        return None
    return (Decimal(part) / Decimal(whole)).quantize(places)


def _round_up(quantity, unit):
    """An order is never fractional pieces, and never a hair short of the need."""
    if quantity <= 0:
        return ZERO.quantize(QTY)
    if unit == "dona":
        return quantity.to_integral_value(rounding=ROUND_CEILING).quantize(QTY)
    return quantity.quantize(QTY, rounding=ROUND_CEILING)


def variant_name(row):
    name = row["product_name"]
    variant = row.get("variant_name") or ""
    if variant and variant.lower() != "standart" and variant != name:
        return f"{name} ({variant})"
    return name


def variant_scope(tenant, currency, *, category=None, search=None, active_only=True):
    """The products of one currency that the filters allow."""
    variants = ProductVariant.objects.filter(tenant=tenant, product__category__currency=currency)
    if active_only:
        variants = variants.filter(is_active=True, product__is_active=True)
    if category:
        variants = variants.filter(Q(product__category_id=category) | Q(product__category__parent_id=category))
    search = (search or "").strip()
    if search:
        variants = variants.filter(
            Q(product__name__icontains=search)
            | Q(name__icontains=search)
            | Q(sku__icontains=search)
            | Q(code__icontains=search)
            | Q(barcode__icontains=search)
        )
    return variants.order_by()


def variant_rows(variants):
    """Name fields of each product, read once: ``{id: {...}}``."""
    return {
        row["id"]: row
        for row in variants.values(
            "id", "sku", "code", "barcode", "unit", "is_active", "created_at",
            "price_recommended",
            product_name=F("product__name"),
            variant_name=F("name"),
            product_active=F("product__is_active"),
            category_name=F("product__category__name"),
        )
    }


def describe(meta):
    """The columns every report shows for a product."""
    return {
        "product_variant_id": meta["id"],
        "name": variant_name(meta),
        "product": meta["product_name"],
        "variant": meta["variant_name"],
        "sku": meta["sku"],
        "code": meta["code"] or "",
        "barcode": meta["barcode"] or "",
        "category": meta["category_name"] or "",
        "unit": meta["unit"],
        "archived": not (meta["is_active"] and meta["product_active"]),
    }


def current_stock(tenant, variants):
    return {
        variant_id: quantity
        for variant_id, quantity in Stock.objects.filter(tenant=tenant, product_variant__in=variants)
        .order_by().values_list("product_variant_id", "quantity")
    }


def last_cost_prices(tenant, variants):
    return {
        variant_id: cost
        for variant_id, cost in Stock.objects.filter(tenant=tenant, product_variant__in=variants, last_cost_price__isnull=False)
        .order_by().values_list("product_variant_id", "last_cost_price")
    }


def shelf_unit_costs(tenant, variants):
    """What one unit on the shelf cost: the remaining batches' average, else the last intake price."""
    costs = last_cost_prices(tenant, variants)
    batches = (
        StockBatch.objects.filter(
            tenant=tenant, product_variant__in=variants, quantity__gt=0, cost_price__isnull=False
        )
        .order_by().values("product_variant_id")
        .annotate(value=Sum(F("quantity") * F("cost_price"), output_field=MONEY), quantity=Sum("quantity"))
    )
    for row in batches:
        if row["quantity"]:
            costs[row["product_variant_id"]] = (row["value"] / row["quantity"]).quantize(CENT, rounding=ROUND_HALF_UP)
    return costs


def supplier_names(tenant, variants):
    """Who brought each product last: the newest batch with a supplier, else the newest intake."""
    names = {}
    movements = (
        StockMovement.objects.filter(tenant=tenant, product_variant__in=variants, direction=StockMovement.DIRECTION_IN)
        .exclude(supplier="")
        .order_by("product_variant_id", "-created_at", "-pk")
        .distinct("product_variant_id")
        .values_list("product_variant_id", "supplier")
    )
    names.update(movements)
    batches = (
        StockBatch.objects.filter(tenant=tenant, product_variant__in=variants)
        .exclude(supplier="")
        .order_by("product_variant_id", "-received_on", "-pk")
        .distinct("product_variant_id")
        .values_list("product_variant_id", "supplier")
    )
    names.update(batches)
    return {variant_id: name.strip() for variant_id, name in names.items() if name and name.strip()}


def supplier_directory_ids(tenant, names):
    """The supplier cards whose names match (case aside): ``{lowercased name: id}``."""
    wanted = {name.lower() for name in names if name}
    if not wanted:
        return {}
    return {
        name: supplier_id
        for supplier_id, name in Supplier.objects.filter(tenant=tenant, is_active=True)
        .annotate(key=Lower("name")).filter(key__in=wanted).values_list("pk", "key")
    }


def sales_by_variant(tenant, currency, start, end, variants):
    """Quantity, revenue and profit of each product sold in the days, by the dashboard's rule."""
    since, until = period_bounds(start, end)
    rows = (
        counted_lines(tenant, currency, since, until)
        .filter(product_variant__in=variants)
        .values("product_variant_id")
        # Not "quantity": an annotation of that name would hide the line's own quantity.
        .annotate(sold=Sum("active_quantity"), revenue=Sum(line_sales()), profit=Sum(line_profit()))
    )
    return {
        row["product_variant_id"]: {
            "quantity": row["sold"] or ZERO,
            "revenue": row["revenue"] or ZERO,
            "profit": row["profit"] or ZERO,
        }
        for row in rows
    }


def signed_quantity():
    return Case(
        When(direction=StockMovement.DIRECTION_IN, then=F("quantity")),
        default=-F("quantity"),
        output_field=DECIMAL,
    )


def daily_nets(tenant, variants, start):
    """``{variant_id: {day: net quantity}}`` for every movement from the start of ``start`` on."""
    since = period_bounds(start, start)[0]
    nets = defaultdict(dict)
    rows = (
        StockMovement.objects.filter(tenant=tenant, product_variant__in=variants, created_at__gte=since)
        .order_by().values("product_variant_id", day=_local_day("created_at"))
        .annotate(net=Sum(signed_quantity()))
    )
    for row in rows:
        nets[row["product_variant_id"]][row["day"]] = row["net"] or ZERO
    return nets


def day_closings(current, nets, start, end):
    """The stock at the end of each day from ``start`` to ``end``, and the stock before ``start``.

    Today's stock is walked back: a day's closing stock is the next day's minus what came in on
    the next day (plus what went out).
    """
    running = (current or ZERO) - sum((net for day, net in nets.items() if day > end), ZERO)
    closings = []
    for offset in range((end - start).days, -1, -1):
        day = start + timedelta(days=offset)
        closings.append(running)
        running -= nets.get(day, ZERO)
    closings.reverse()
    return running, closings


def stock_days(current, nets, start, end, first_day):
    """Days the product was on the shelf, out of the days it existed in ``start``..``end``.

    A day is out of stock when the shelf was empty when it opened and when it closed, and nothing
    moved in between (goods that came in and sold out the same day were on the shelf).
    """
    first = max(start, first_day)
    if first > end:
        return 0, 0
    opening, closings = day_closings(current, nets, first, end)
    out = 0
    previous = opening
    for offset, closing in enumerate(closings):
        if previous <= 0 and closing <= 0 and first + timedelta(days=offset) not in nets:
            out += 1
        previous = closing
    counted = (end - first).days + 1
    return counted - out, out


def _local_date(moment):
    return timezone.localtime(moment).date() if moment else None


def first_movements(tenant, variants):
    """``{variant_id: day}`` of each product's first stock movement: when it reached the shelf."""
    rows = (
        StockMovement.objects.filter(tenant=tenant, product_variant__in=variants)
        .order_by().values("product_variant_id").annotate(first=Min("created_at"))
        .values_list("product_variant_id", "first")
    )
    return {variant_id: _local_date(first) for variant_id, first in rows}


def on_shelf_since(meta, firsts):
    """The first day a product could be sold: not before it was made, nor before its first intake."""
    created = _local_date(meta["created_at"])
    arrived = firsts.get(meta["id"])
    return max(created, arrived) if arrived else created


# ---------------------------------------------------------------- daily average and norm


def plan_numbers(*, sold, in_stock_days, minimum, lead_days, cover_days, stock, unit):
    """One product's daily average, norm, order and days left (the reorder report's formulas).

    Norm = daily average × (delivery days + days the order should last), at least the minimum.
    Order = norm − stock, rounded up (whole pieces for “dona”).
    """
    average = (sold / in_stock_days).quantize(QTY) if in_stock_days and sold > 0 else ZERO.quantize(QTY)
    norm = (average * (lead_days + cover_days)).quantize(QTY)
    if minimum is not None and minimum > norm:
        norm = minimum.quantize(QTY)
    order = _round_up(norm - stock, unit)
    days_left = (stock / average).quantize(Decimal("0.1")) if average > 0 else None
    return {"average": average, "norm": norm, "order": order, "days_left": days_left}


class StockPlanner:
    """Daily averages and norms of products, from the shop's planning rule."""

    def __init__(self, tenant, currency, variants, *, today):
        self.settings = planning_settings(tenant)
        self.today = today
        self.end = today - timedelta(days=1)
        self.start = today - timedelta(days=self.settings.history_days)
        self.norms = norms_by_variant(tenant)
        self.sales = sales_by_variant(tenant, currency, self.start, self.end, variants)
        sold_ids = [variant_id for variant_id, row in self.sales.items() if row["quantity"] > 0]
        self.nets = daily_nets(tenant, sold_ids, self.start) if sold_ids else {}

    def numbers(self, variant_id, meta, stock):
        sale = self.sales.get(variant_id, {"quantity": ZERO, "revenue": ZERO, "profit": ZERO})
        in_stock = 0
        if sale["quantity"] > 0:
            in_stock, _ = stock_days(stock, self.nets.get(variant_id, {}), self.start, self.end, _local_date(meta["created_at"]))
        minimum, lead = self.norms.get(variant_id, (None, None))
        lead_days = self.settings.lead_days if lead is None else lead
        numbers = plan_numbers(
            sold=sale["quantity"], in_stock_days=in_stock, minimum=minimum, lead_days=lead_days,
            cover_days=self.settings.cover_days, stock=stock, unit=meta["unit"],
        )
        unit_profit = (sale["profit"] / sale["quantity"]) if sale["quantity"] > 0 else ZERO
        return {
            **numbers,
            "sold": _quantity(sale["quantity"]),
            "in_stock_days": in_stock,
            "min_quantity": minimum,
            "lead_days": lead_days,
            "own_lead_days": lead,
            "daily_profit": _money(numbers["average"] * unit_profit),
        }

    def describe_rule(self):
        return {
            "history_days": self.settings.history_days,
            "lead_days": self.settings.lead_days,
            "cover_days": self.settings.cover_days,
            "history_from": self.start.isoformat(),
            "history_to": self.end.isoformat(),
        }


def history_warning(tenant, history_days, today):
    first = Sale.objects.filter(tenant=tenant).aggregate(first=Min("created_at"))["first"]
    if first is None:
        return "Hali savdo bo‘lmagan: tavsiya faqat minimal qoldiq qo‘yilgan tovarlar uchun."
    age = (today - _local_date(first)).days
    if age < history_days:
        return (
            f"Savdo boshlanganiga {age} kun bo‘ldi: o‘rtacha sotuv {history_days} kunlik tarixdan kam ma’lumotga "
            "tayanadi, tavsiya taxminiy."
        )
    return ""


# ---------------------------------------------------------------- reports


class StockAnalysisService:
    @staticmethod
    def reorder(tenant, *, currency="UZS", category=None, search=None, supplier=None, show_all=False, today=None):
        """F-09 recommended order: what to buy so each product lasts until the next delivery."""
        check_currency(currency)
        today = _today(today)
        variants = variant_scope(tenant, currency, category=category, search=search)
        planner = StockPlanner(tenant, currency, variants, today=today)
        candidates = set(planner.sales) | {variant_id for variant_id, (minimum, _) in planner.norms.items() if minimum is not None}
        variants = variants.filter(pk__in=candidates)
        metas = variant_rows(variants)
        stock = current_stock(tenant, variants)
        costs = last_cost_prices(tenant, variants)
        suppliers = supplier_names(tenant, variants)
        wanted_supplier = (supplier or "").strip().lower()
        rows = []
        for variant_id, meta in metas.items():
            name = suppliers.get(variant_id, "")
            if wanted_supplier and (name.lower() if name else "-") != wanted_supplier:
                continue
            quantity = stock.get(variant_id, ZERO)
            numbers = planner.numbers(variant_id, meta, quantity)
            if numbers["norm"] <= 0 and numbers["sold"] <= 0:
                continue
            if not show_all and numbers["order"] <= 0:
                continue
            unit_cost = costs.get(variant_id)
            if quantity <= 0:
                state = "out"
            elif numbers["days_left"] is not None and numbers["days_left"] < numbers["lead_days"]:
                state = "urgent"
            elif numbers["order"] > 0:
                state = "order"
            else:
                state = "enough"
            rows.append({
                **describe(meta),
                "supplier": name,
                "stock": _quantity(quantity),
                **numbers,
                "unit_cost": unit_cost,
                "order_sum": _money(numbers["order"] * unit_cost) if unit_cost is not None else None,
                "state": state,
            })
        state_order = {"out": 0, "urgent": 1, "order": 2, "enough": 3}
        rows.sort(key=lambda row: (
            (row["supplier"] or "￿").lower(), state_order[row["state"]],
            row["days_left"] if row["days_left"] is not None else Decimal("1e9"), row["name"].lower(),
        ))
        directory = supplier_directory_ids(tenant, {row["supplier"] for row in rows})
        groups = {}
        for row in rows:
            key = row["supplier"] or ""
            group = groups.setdefault(key, {
                "supplier": key, "supplier_label": key or NO_SUPPLIER,
                "supplier_id": directory.get(key.lower()) if key else None,
                "products": 0, "to_order": 0, "order_sum": ZERO, "unpriced": 0,
            })
            group["products"] += 1
            if row["order"] > 0:
                group["to_order"] += 1
                if row["order_sum"] is None:
                    group["unpriced"] += 1
                else:
                    group["order_sum"] += row["order_sum"]
        totals = {
            "products": len(rows),
            "to_order": sum(1 for row in rows if row["order"] > 0),
            "out_of_stock": sum(1 for row in rows if row["state"] == "out"),
            "urgent": sum(1 for row in rows if row["state"] == "urgent"),
            "order_sum": _money(sum((row["order_sum"] or ZERO for row in rows if row["order"] > 0), ZERO)),
            "unpriced": sum(1 for row in rows if row["order"] > 0 and row["order_sum"] is None),
        }
        return {
            "kind": "reorder",
            "currency": currency,
            "today": today,
            "rule": planner.describe_rule(),
            "warning": history_warning(tenant, planner.settings.history_days, today),
            "rows": rows,
            "groups": list(groups.values()),
            "totals": totals,
        }

    @staticmethod
    def balance(tenant, *, start, end, currency="UZS", category=None, search=None, show_zero=False, today=None):
        """F-27 stock on a date and F-08 product movements: opening, every kind of movement, closing."""
        check_currency(currency)
        today = _today(today)
        if end > today:
            raise StockAnalysisError("Kelajakdagi sana uchun qoldiq yo‘q: tugash sanasi bugundan keyin bo‘lmasin.")
        if start > end:
            raise StockAnalysisError("Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.")
        if (end - start).days + 1 > MAX_PERIOD_DAYS:
            raise StockAnalysisError(f"Oraliq ko‘pi bilan {MAX_PERIOD_DAYS} kun bo‘lishi mumkin.")
        variants = variant_scope(tenant, currency, category=category, search=search, active_only=False)
        since, until = period_bounds(start, end)
        movements = (
            StockMovement.objects.filter(tenant=tenant, product_variant__in=variants, created_at__gte=since)
            .order_by().values("product_variant_id", "type")
            .annotate(
                period=Sum(Case(When(created_at__lte=until, then=signed_quantity()), default=Value(ZERO), output_field=DECIMAL)),
                after=Sum(Case(When(created_at__gt=until, then=signed_quantity()), default=Value(ZERO), output_field=DECIMAL)),
            )
        )
        moved = defaultdict(lambda: defaultdict(lambda: ZERO))
        later = defaultdict(lambda: ZERO)
        for row in movements:
            column = MOVEMENT_COLUMNS.get(row["type"], "other")
            moved[row["product_variant_id"]][column] += row["period"] or ZERO
            later[row["product_variant_id"]] += row["after"] or ZERO
        stock = current_stock(tenant, variants)
        if show_zero:
            scoped = variants
        else:
            # A product that moved only after the period may still have had stock in it.
            candidates = set(moved) | set(later) | {variant_id for variant_id, quantity in stock.items() if quantity}
            scoped = variants.filter(pk__in=candidates)
        metas = variant_rows(scoped)
        closing_costs = _intake_costs_until(tenant, scoped, until)
        opening_costs = _intake_costs_until(tenant, scoped, since, before=True)
        fallback = last_cost_prices(tenant, scoped)
        columns = list(COLUMN_SIGNS)
        rows = []
        for variant_id, meta in metas.items():
            closing = stock.get(variant_id, ZERO) - later[variant_id]
            changes = moved[variant_id]
            opening = closing - sum(changes.values(), ZERO)
            if not show_zero and not opening and not closing and not any(changes.values()):
                continue
            closing_cost = closing_costs.get(variant_id, fallback.get(variant_id))
            opening_cost = opening_costs.get(variant_id, closing_cost)
            row = {
                **describe(meta),
                "opening": _quantity(opening),
                **{column: _quantity(changes[column] * COLUMN_SIGNS[column]) for column in columns},
                "closing": _quantity(closing),
                "unit_cost": closing_cost,
                "opening_value": _money(opening * opening_cost) if opening_cost is not None else None,
                "closing_value": _money(closing * closing_cost) if closing_cost is not None else None,
                "sale_value": _money(closing * meta["price_recommended"]) if meta["price_recommended"] is not None else None,
            }
            rows.append(row)
        rows.sort(key=lambda row: (row["name"].lower(), row["product_variant_id"]))
        units = defaultdict(lambda: {"opening": ZERO, "closing": ZERO, **{column: ZERO for column in columns}})
        for row in rows:
            unit = units[row["unit"]]
            for key in ("opening", "closing", *columns):
                unit[key] += row[key]
        totals = {
            "products": len(rows),
            "by_unit": [{"unit": unit, **values} for unit, values in sorted(units.items())],
            "opening_value": _money(sum((row["opening_value"] or ZERO for row in rows), ZERO)),
            "closing_value": _money(sum((row["closing_value"] or ZERO for row in rows), ZERO)),
            "sale_value": _money(sum((row["sale_value"] or ZERO for row in rows), ZERO)),
            "unpriced": sum(1 for row in rows if row["closing"] and row["closing_value"] is None),
        }
        return {
            "kind": "balance", "currency": currency, "date_from": start, "date_to": end,
            "today": today, "rows": rows, "totals": totals,
        }

    @staticmethod
    def abc(tenant, *, currency="UZS", end=None, category=None, search=None, today=None):
        """F-08 ABC: three 30-day windows, classes by quantity, revenue and profit, and stability."""
        check_currency(currency)
        today = _today(today)
        end = end or today
        if end > today:
            raise StockAnalysisError("Tahlil sanasi bugundan keyin bo‘lmasin.")
        windows = []
        for index in range(ABC_WINDOWS, 0, -1):
            window_end = end - timedelta(days=ABC_WINDOW_DAYS * (index - 1))
            windows.append((window_end - timedelta(days=ABC_WINDOW_DAYS - 1), window_end))
        variants = variant_scope(tenant, currency, category=category, search=search)
        sales = [sales_by_variant(tenant, currency, start, stop, variants) for start, stop in windows]
        sold_ids = set().union(*(set(window) for window in sales))
        scoped = variants.filter(pk__in=sold_ids)
        metas = variant_rows(scoped)
        stock = current_stock(tenant, scoped)
        firsts = first_movements(tenant, scoped)
        rows = []
        for variant_id, meta in metas.items():
            per_window = [window.get(variant_id, {"quantity": ZERO, "revenue": ZERO, "profit": ZERO}) for window in sales]
            quantity = sum((item["quantity"] for item in per_window), ZERO)
            if quantity <= 0:
                continue
            created = on_shelf_since(meta, firsts)
            # Windows that began before the product reached the shelf would read as weak months.
            lived = [item["quantity"] for item, (start, _) in zip(per_window, windows, strict=True) if created <= start]
            last_rate = per_window[-1]["quantity"] / ABC_WINDOW_DAYS
            on_hand = stock.get(variant_id, ZERO)
            rows.append({
                **describe(meta),
                "windows": [
                    {"quantity": _quantity(item["quantity"]), "revenue": _money(item["revenue"]), "profit": _money(item["profit"])}
                    for item in per_window
                ],
                "quantity": _quantity(quantity),
                "revenue": _money(sum((item["revenue"] for item in per_window), ZERO)),
                "profit": _money(sum((item["profit"] for item in per_window), ZERO)),
                "stability": stability(lived),
                "stock": _quantity(on_hand),
                "stock_days": (on_hand / last_rate).quantize(Decimal("0.1")) if last_rate > 0 else None,
            })
        summary = {}
        for metric in ("quantity", "revenue", "profit"):
            assign_classes(rows, metric)
            summary[metric] = class_summary(rows, metric)
        rows.sort(key=lambda row: (-row["revenue"], -row["quantity"], row["name"].lower()))
        return {
            "kind": "abc", "currency": currency, "date_to": end, "today": today,
            "windows": [{"date_from": start, "date_to": stop} for start, stop in windows],
            "rows": rows, "summary": summary,
            "totals": {
                "products": len(rows),
                "quantity_by_unit": _sum_by_unit(rows, "quantity"),
                "revenue": _money(sum((row["revenue"] for row in rows), ZERO)),
                "profit": _money(sum((row["profit"] for row in rows), ZERO)),
            },
        }

    @staticmethod
    def out_of_stock(tenant, *, start, end, currency="UZS", category=None, search=None, today=None):
        """F-08 OOS: days a selling product was off the shelf, and the sales and profit lost."""
        check_currency(currency)
        today = _today(today)
        if end > today:
            raise StockAnalysisError("Tugash sanasi bugundan keyin bo‘lmasin.")
        if start > end:
            raise StockAnalysisError("Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.")
        if (end - start).days + 1 > MAX_OOS_DAYS:
            raise StockAnalysisError(f"Bu tahlil ko‘pi bilan {MAX_OOS_DAYS} kunlik oraliq uchun.")
        history_start = start - timedelta(days=OOS_HISTORY_DAYS)
        history_end = start - timedelta(days=1)
        variants = variant_scope(tenant, currency, category=category, search=search)
        period_sales = sales_by_variant(tenant, currency, start, end, variants)
        earlier_sales = sales_by_variant(tenant, currency, history_start, history_end, variants)
        candidates = {key for key, row in period_sales.items() if row["quantity"] > 0}
        candidates |= {key for key, row in earlier_sales.items() if row["quantity"] > 0}
        scoped = variants.filter(pk__in=candidates)
        metas = variant_rows(scoped)
        stock = current_stock(tenant, scoped)
        nets = daily_nets(tenant, scoped, history_start)
        firsts = first_movements(tenant, scoped)
        empty = {"quantity": ZERO, "revenue": ZERO, "profit": ZERO}
        rows = []
        for variant_id, meta in metas.items():
            on_hand = stock.get(variant_id, ZERO)
            # Days before the first intake are not "out of stock": the product was not on sale yet.
            created = on_shelf_since(meta, firsts)
            in_stock, out = stock_days(on_hand, nets.get(variant_id, {}), start, end, created)
            if not out:
                continue
            sale = period_sales.get(variant_id, empty)
            basis = "period"
            if in_stock and sale["quantity"] > 0:
                average = sale["quantity"] / in_stock
            else:
                # Off the shelf for the whole period: the 90 days before tell what it sold.
                sale = earlier_sales.get(variant_id, empty)
                earlier_in_stock, _ = stock_days(on_hand, nets.get(variant_id, {}), history_start, history_end, created)
                average = sale["quantity"] / earlier_in_stock if earlier_in_stock and sale["quantity"] > 0 else ZERO
                basis = "before"
            lost = (average * out).quantize(QTY)
            price = (sale["revenue"] / sale["quantity"]) if sale["quantity"] > 0 else ZERO
            unit_profit = (sale["profit"] / sale["quantity"]) if sale["quantity"] > 0 else ZERO
            rows.append({
                **describe(meta),
                "stock": _quantity(on_hand),
                "out_now": on_hand <= 0,
                "out_days": out,
                "in_stock_days": in_stock,
                "sold": _quantity(period_sales.get(variant_id, empty)["quantity"]),
                "average": average.quantize(QTY),
                "average_basis": basis,
                "lost_quantity": lost,
                "price": _money(price),
                "unit_profit": _money(unit_profit),
                "lost_revenue": _estimate(lost * price, currency),
                "lost_profit": _estimate(lost * unit_profit, currency),
            })
        rows.sort(key=lambda row: (-row["lost_revenue"], -row["out_days"], row["name"].lower()))
        return {
            "kind": "oos", "currency": currency, "date_from": start, "date_to": end, "today": today,
            "rows": rows,
            "totals": {
                "products": len(rows),
                "out_now": sum(1 for row in rows if row["out_now"]),
                "out_days": sum(row["out_days"] for row in rows),
                "lost_by_unit": _sum_by_unit(rows, "lost_quantity"),
                "lost_revenue": _money(sum((row["lost_revenue"] for row in rows), ZERO)),
                "lost_profit": _money(sum((row["lost_profit"] for row in rows), ZERO)),
            },
        }

    @staticmethod
    def frozen(tenant, *, currency="UZS", category=None, search=None, today=None):
        """F-08 frozen money: stock above the norm, and what that excess cost."""
        check_currency(currency)
        today = _today(today)
        variants = variant_scope(tenant, currency, category=category, search=search, active_only=False)
        stocked = variants.filter(stock__quantity__gt=0)
        planner = StockPlanner(tenant, currency, stocked, today=today)
        metas = variant_rows(stocked)
        stock = current_stock(tenant, stocked)
        costs = shelf_unit_costs(tenant, stocked)
        rows = []
        total_value = ZERO
        for variant_id, meta in metas.items():
            on_hand = stock.get(variant_id, ZERO)
            if on_hand <= 0:
                continue
            numbers = planner.numbers(variant_id, meta, on_hand)
            unit_cost = costs.get(variant_id)
            value = _money(on_hand * unit_cost) if unit_cost is not None else None
            total_value += value or ZERO
            excess = max(ZERO, on_hand - numbers["norm"]).quantize(QTY)
            if excess <= 0:
                continue
            rows.append({
                **describe(meta),
                "stock": _quantity(on_hand),
                "average": numbers["average"],
                "norm": numbers["norm"],
                "min_quantity": numbers["min_quantity"],
                "excess": excess,
                # Days of sales the excess holds; none when the product does not sell.
                "excess_days": (excess / numbers["average"]).quantize(Decimal("0.1")) if numbers["average"] > 0 else None,
                "unit_cost": unit_cost,
                "value": value,
                "frozen": _money(excess * unit_cost) if unit_cost is not None else None,
                "share": _share(excess, on_hand),
            })
        rows.sort(key=lambda row: (
            -(row["frozen"] or ZERO),
            -(row["excess_days"] if row["excess_days"] is not None else Decimal("1e9")),
            row["name"].lower(),
        ))
        frozen_total = _money(sum((row["frozen"] or ZERO for row in rows), ZERO))
        return {
            "kind": "frozen", "currency": currency, "today": today, "rule": planner.describe_rule(),
            "rows": rows,
            "totals": {
                "products": len(rows),
                "stock_value": _money(total_value),
                "frozen": frozen_total,
                "share": _share(frozen_total, total_value),
                "excess_by_unit": _sum_by_unit(rows, "excess"),
                "unpriced": sum(1 for row in rows if row["frozen"] is None),
            },
        }

    @staticmethod
    def unsold(tenant, *, currency="UZS", days=30, category=None, search=None, today=None):
        """F-08 unsold goods: on the shelf but not sold for ``days`` days or more."""
        check_currency(currency)
        today = _today(today)
        if days not in UNSOLD_CHOICES:
            raise StockAnalysisError("Kunlar 30, 60, 90 yoki 180 bo‘lishi mumkin.")
        variants = variant_scope(tenant, currency, category=category, search=search, active_only=False)
        stocked = variants.filter(stock__quantity__gt=0)
        last_sales = dict(
            SaleItem.objects.filter(sale__tenant=tenant, sale__status__in=SALE_STATUSES, product_variant__in=stocked)
            .annotate(active_quantity=effective_quantity_expression()).filter(active_quantity__gt=0)
            .order_by().values("product_variant_id").annotate(last=Max("sale__created_at"))
            .values_list("product_variant_id", "last")
        )
        cutoff = today - timedelta(days=days)
        metas = variant_rows(stocked)
        wanted = [
            variant_id for variant_id in metas
            if last_sales.get(variant_id) is None or _local_date(last_sales[variant_id]) <= cutoff
        ]
        scoped = stocked.filter(pk__in=wanted)
        stock = current_stock(tenant, scoped)
        costs = shelf_unit_costs(tenant, scoped)
        intakes = {
            row[0]: row[1:]
            for row in StockMovement.objects.filter(tenant=tenant, product_variant__in=scoped, type=StockMovement.TYPE_KIRIM)
            .order_by("product_variant_id", "-created_at", "-pk").distinct("product_variant_id")
            .values_list("product_variant_id", "created_at", "quantity")
        }
        counts = dict(
            WarehouseDocumentLine.objects.filter(
                document__tenant=tenant, document__kind=WarehouseDocument.KIND_STOCKTAKE,
                document__status=WarehouseDocument.STATUS_COMPLETED, product_variant__in=scoped,
            )
            .order_by().values("product_variant_id").annotate(last=Max("document__completed_at"))
            .values_list("product_variant_id", "last")
        )
        rows = []
        for variant_id in wanted:
            meta = metas[variant_id]
            on_hand = stock.get(variant_id, ZERO)
            last_sale = _local_date(last_sales.get(variant_id))
            intake_at, intake_quantity = intakes.get(variant_id, (None, None))
            intake_day = _local_date(intake_at)
            counted_day = _local_date(counts.get(variant_id))
            since = last_sale or intake_day or _local_date(meta["created_at"])
            unit_cost = costs.get(variant_id)
            rows.append({
                **describe(meta),
                "stock": _quantity(on_hand),
                "last_sale": last_sale,
                "days_without_sale": (today - since).days if since else None,
                "never_sold": last_sale is None,
                "last_intake": intake_day,
                "last_intake_quantity": _quantity(intake_quantity) if intake_quantity is not None else None,
                "last_count": counted_day,
                "days_since_count": (today - counted_day).days if counted_day else None,
                "unit_cost": unit_cost,
                "value": _money(on_hand * unit_cost) if unit_cost is not None else None,
            })
        rows.sort(key=lambda row: (
            not row["never_sold"], -(row["days_without_sale"] or 0), -(row["value"] or ZERO), row["name"].lower(),
        ))
        return {
            "kind": "unsold", "currency": currency, "days": days, "today": today, "rows": rows,
            "totals": {
                "products": len(rows),
                "never_sold": sum(1 for row in rows if row["never_sold"]),
                "stock_by_unit": _sum_by_unit(rows, "stock"),
                "value": _money(sum((row["value"] or ZERO for row in rows), ZERO)),
                "unpriced": sum(1 for row in rows if row["value"] is None),
            },
        }


# ---------------------------------------------------------------- helpers of the reports


def _intake_costs_until(tenant, variants, moment, before=False):
    """The newest intake price of each product up to a moment (or strictly before it)."""
    bound = {"created_at__lt": moment} if before else {"created_at__lte": moment}
    return dict(
        StockMovement.objects.filter(
            tenant=tenant, product_variant__in=variants, type=StockMovement.TYPE_KIRIM,
            cost_price__isnull=False, **bound,
        )
        .order_by("product_variant_id", "-created_at", "-pk").distinct("product_variant_id")
        .values_list("product_variant_id", "cost_price")
    )


def _sum_by_unit(rows, key):
    units = defaultdict(lambda: ZERO)
    for row in rows:
        if row[key] is not None:
            units[row["unit"]] += row[key]
    return [{"unit": unit, "quantity": _quantity(value)} for unit, value in sorted(units.items())]


def stability(quantities):
    """XYZ: how even the 30-day quantities are (coefficient of variation)."""
    if len(quantities) < 2:
        return {"class": "new", "cv": None}
    mean = sum(quantities, ZERO) / len(quantities)
    if mean <= 0:
        return {"class": "Z", "cv": None}
    cv = (Decimal(str(pstdev([float(value) for value in quantities]))) / mean).quantize(RATE)
    if cv <= STABLE_CV:
        return {"class": "X", "cv": cv}
    if cv <= VARIABLE_CV:
        return {"class": "Y", "cv": cv}
    return {"class": "Z", "cv": cv}


def assign_classes(rows, metric):
    """A, B or C by a product's share of the total: A until 80%, B until 95%, then C.

    The product that crosses a line stays in the upper class, so A always holds at least 80%.
    A product that lost money (profit at or below zero) is C.
    """
    positive = [row for row in rows if row[metric] > 0]
    total = sum((row[metric] for row in positive), ZERO)
    running = ZERO
    for row in sorted(positive, key=lambda item: (-item[metric], item["name"].lower())):
        before = running / total if total else ONE
        row[f"class_{metric}"] = "A" if before < A_SHARE else "B" if before < B_SHARE else "C"
        running += row[metric]
        row[f"share_{metric}"] = _share(row[metric], total)
    for row in rows:
        if row[metric] <= 0:
            row[f"class_{metric}"] = "C"
            row[f"share_{metric}"] = None


def class_summary(rows, metric):
    summary = {}
    total = sum((row[metric] for row in rows if row[metric] > 0), ZERO)
    for name in ("A", "B", "C"):
        members = [row for row in rows if row[f"class_{metric}"] == name]
        part = sum((row[metric] for row in members if row[metric] > 0), ZERO)
        summary[name] = {"products": len(members), "share": _share(part, total)}
    return summary


def parse_day(value, field):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise StockAnalysisError(f"{field} YYYY-MM-DD shaklida bo‘lishi kerak.") from None
