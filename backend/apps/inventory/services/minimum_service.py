"""The minimum that makes a product "kam qolgan": its own (F-09), else its category's.

Both are kept beside the replicated models (see ``stock_norm_model``), so an offline desktop gets
them in ``pos_policy`` with each snapshot, as it gets the extra barcodes and the scale PLUs.
A minimum is only a warning: nothing here stops a sale.
"""

from decimal import Decimal

from django.conf import settings

from apps.inventory.models import CategoryStockNorm, StockNorm

UNCHANGED = object()
STEP = Decimal("0.001")
POLICY_KEY = "stock_minimums"


def _desktop() -> bool:
    return bool(getattr(settings, "DESKTOP_MODE", False))


def _number(value) -> Decimal | None:
    try:
        number = Decimal(str(value))
    except (ArithmeticError, ValueError, TypeError):
        return None
    return number if number.is_finite() and number >= 0 else None


def _stored() -> dict[str, dict[int, Decimal]]:
    """What the server last sent this desktop; anything unreadable is left out."""
    from apps.desktop_sync.local import get_state

    policy = (get_state("pos_policy") or {}).get(POLICY_KEY)
    result = {}
    for kind in ("goods", "categories"):
        rows = policy.get(kind) if isinstance(policy, dict) else None
        rows = rows if isinstance(rows, dict) else {}
        result[kind] = {
            int(key): number for key, value in rows.items()
            if str(key).isdecimal() and (number := _number(value)) is not None
        }
    return result


def goods_minimums(tenant_id) -> dict[int, Decimal]:
    """``{variant_id: minimum}`` of the products that set their own."""
    if _desktop():
        return _stored()["goods"]
    return dict(
        StockNorm.objects.filter(tenant_id=tenant_id, min_quantity__isnull=False)
        .values_list("product_variant_id", "min_quantity")
    )


def category_minimums(tenant_id) -> dict[int, Decimal]:
    """``{category_id: minimum}`` as set on the categories themselves, without inheritance."""
    if _desktop():
        return _stored()["categories"]
    return dict(CategoryStockNorm.objects.filter(tenant_id=tenant_id).values_list("category_id", "min_quantity"))


class StockMinimums:
    """Every minimum of a shop, read once and asked for each product of a list."""

    def __init__(self, tenant_id):
        from apps.catalog.models import Category

        self.goods = goods_minimums(tenant_id)
        self.own_categories = category_minimums(tenant_id)
        self.categories = dict(self.own_categories)
        if self.own_categories:
            children = Category.objects.filter(parent_id__in=self.own_categories).values_list("pk", "parent_id")
            for category_id, parent_id in children:
                self.categories.setdefault(category_id, self.own_categories[parent_id])

    def of(self, variant_id, category_id) -> Decimal | None:
        own = self.goods.get(variant_id)
        return self.categories.get(category_id) if own is None else own


def minimums_in(context: dict, tenant_id) -> StockMinimums:
    """The shop's minimums, read once per response (``context`` is the serializers' own dict)."""
    cache = context.setdefault("_stock_minimums", {})
    if tenant_id not in cache:
        cache[tenant_id] = StockMinimums(tenant_id)
    return cache[tenant_id]


def quantity_text(value) -> str | None:
    """A quantity for the API, without trailing zeros: "5", "2.5"; ``None`` stays ``None``."""
    return None if value is None else f"{Decimal(value).normalize():f}"


def set_category_minimum(category, value, *, actor=None) -> None:
    """Set a category's minimum; ``None`` or 0 removes it. The change shows in the category's history."""
    value = None if value is None else Decimal(value).quantize(STEP)
    if value is not None and value <= 0:
        value = None
    if _desktop():
        # The queued command sets it on the server; until the next snapshot this copy answers.
        from apps.desktop_sync.local import get_state, set_state

        policy = dict(get_state("pos_policy") or {})
        stored = policy.get(POLICY_KEY)
        stored = dict(stored) if isinstance(stored, dict) else {}
        rows = stored.get("categories")
        rows = dict(rows) if isinstance(rows, dict) else {}
        if value is None:
            rows.pop(str(category.pk), None)
        else:
            rows[str(category.pk)] = str(value)
        set_state("pos_policy", {**policy, POLICY_KEY: {**stored, "categories": rows}})
        return
    row = CategoryStockNorm.objects.select_for_update().filter(category=category).first()
    if value is None:
        if row is not None:
            row.delete()
        return
    if row is None:
        row = CategoryStockNorm(tenant_id=category.tenant_id, category=category)
    elif row.min_quantity == value:
        return
    row.min_quantity, row.updated_by = value, actor
    row.save()


def policy(tenant) -> dict:
    """The part of the desktop's ``pos_policy`` that shows low stock offline."""
    return {
        POLICY_KEY: {
            "goods": {str(key): str(value) for key, value in goods_minimums(tenant.pk).items()},
            "categories": {str(key): str(value) for key, value in category_minimums(tenant.pk).items()},
        }
    }
