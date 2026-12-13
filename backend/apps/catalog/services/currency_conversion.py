"""Moving a category's goods to the other currency at a rate the owner gives ("Valyutani almashtirish").

A variant's currency is its category's, and its money is kept without a currency of its own:
the three sale prices, the batches' and the stock's cost, the cost on every stock movement and
the price history. Changing only the category's currency would read "$4" as "4 so'm", which is
why the category edit refuses goods with stock or history. This operation changes the currency
and every one of those amounts together, at one rate, in one transaction:

- USD → UZS multiplies by the rate (1 USD = rate UZS), UZS → USD divides; amounts keep cents.
- Goods that money of another record already depends on are refused: anything sold (receipts,
  B2B), moved between shops, written on a warehouse document (its supplier owes in the
  document's currency), in a bundle recipe or a promotion. Goods brought by a file import or
  the old program's opening stock have none of these.
- The whole category moves with its subcategories; the preview shows what will change.
- The audit journal keeps who did it, when, the rate and the counts.

It runs on the live server only (a desktop replica proxies it there).
"""

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Q, Sum

from apps.catalog.models import BundleRecipe, BundleRecipeLine, Category, PriceChange, ProductVariant, VariantCard
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import Stock, StockBatch, StockMovement, TenantTransferItem, WarehouseDocumentLine
from apps.sales.models import Promotion, SaleItem

CURRENCIES = ("UZS", "USD")
MAX_RATE = Decimal("10000000")
CENT = Decimal("0.01")


class CurrencyConversionError(Exception):
    pass


def parse_rate(value) -> Decimal:
    try:
        rate = Decimal(str(value).replace(" ", "").replace(",", "."))
    except (InvalidOperation, ValueError):
        raise CurrencyConversionError("Kurs son bo‘lishi kerak.") from None
    if not rate.is_finite() or rate <= 0 or rate > MAX_RATE:
        raise CurrencyConversionError("Kurs 0 dan katta va 10 000 000 dan oshmasligi kerak.")
    if rate.as_tuple().exponent < -6:
        raise CurrencyConversionError("Kursda verguldan keyin 6 tadan ko‘p raqam bo‘lmaydi.")
    return rate


def _convert(amount, source: str, rate: Decimal):
    if amount is None:
        return None
    value = Decimal(amount) * rate if source == "USD" else Decimal(amount) / rate
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def _variants(category):
    return ProductVariant.objects.filter(Q(product__category=category) | Q(product__category__parent=category))


def _blockers(variant_ids):
    """Records whose money already depends on these goods' currency: per kind, how many goods
    and a few of their names."""
    ids = list(variant_ids)
    promotions = Promotion.objects.filter(Q(buy_variant_id__in=ids) | Q(gift_variant_id__in=ids) | Q(variants__in=ids))
    linked = {
        "sotilgan (chek yoki B2B)": [
            SaleItem.objects.filter(product_variant_id__in=ids).values_list("product_variant_id", flat=True),
            SaleItem.objects.filter(b2b_target_variant_id__in=ids).values_list("b2b_target_variant_id", flat=True),
        ],
        "do‘konlar orasida ko‘chirilgan": [
            TenantTransferItem.objects.filter(source_variant_id__in=ids).values_list("source_variant_id", flat=True),
            TenantTransferItem.objects.filter(destination_variant_id__in=ids).values_list("destination_variant_id", flat=True),
        ],
        "ombor hujjatida bor": [WarehouseDocumentLine.objects.filter(product_variant_id__in=ids).values_list("product_variant_id", flat=True)],
        "to‘plam tarkibida yoki o‘zi to‘plam": [
            BundleRecipeLine.objects.filter(product_variant_id__in=ids).values_list("product_variant_id", flat=True),
            BundleRecipe.objects.filter(product_variant_id__in=ids).values_list("product_variant_id", flat=True),
        ],
        "aksiyada": [
            promotions.values_list("buy_variant_id", flat=True),
            promotions.values_list("gift_variant_id", flat=True),
            promotions.values_list("variants__id", flat=True),
        ],
    }
    wanted = set(ids)
    found = []
    for reason, queries in linked.items():
        hit = {value for query in queries for value in query if value in wanted}
        if hit:
            names = list(ProductVariant.objects.filter(pk__in=hit).order_by("product__name").values_list("product__name", flat=True)[:5])
            found.append({"reason": reason, "count": len(hit), "examples": names})
    return found


def _check(category, currency):
    if category.parent_id is not None:
        raise CurrencyConversionError("Valyuta asosiy kategoriyada almashtiriladi; ichki kategoriyalar u bilan birga o‘tadi.")
    if currency not in CURRENCIES:
        raise CurrencyConversionError("Valyuta UZS yoki USD bo‘lishi kerak.")
    if currency == category.currency:
        raise CurrencyConversionError(f"Kategoriya allaqachon {currency}da.")


def _stock_value(variant_ids):
    rows = Stock.objects.filter(product_variant_id__in=variant_ids, quantity__gt=0).values_list("quantity", "last_cost_price")
    return sum((quantity * (cost or 0) for quantity, cost in rows), Decimal("0")).quantize(CENT)


class CurrencyConversionService:
    @classmethod
    def preview(cls, *, category: Category, currency: str, rate) -> dict:
        _check(category, currency)
        rate = parse_rate(rate)
        variants = list(_variants(category).select_related("product").order_by("product__name", "pk"))
        ids = [variant.pk for variant in variants]
        in_stock = Stock.objects.filter(product_variant_id__in=ids, quantity__gt=0)
        value = _stock_value(ids)
        return {
            "category": category.pk,
            "from": category.currency,
            "to": currency,
            "rate": str(rate),
            "variants": len(ids),
            "in_stock": in_stock.count(),
            "quantity": str(in_stock.aggregate(total=Sum("quantity"))["total"] or 0),
            "stock_value": str(value),
            "stock_value_after": str(_convert(value, category.currency, rate)),
            "examples": [
                {
                    "name": variant.product.name,
                    "price": str(variant.price_recommended),
                    "price_after": str(_convert(variant.price_recommended, category.currency, rate)),
                }
                for variant in variants[:5]
            ],
            "blockers": _blockers(ids),
        }

    @classmethod
    @transaction.atomic
    def convert(cls, *, category: Category, currency: str, rate, actor, reason: str = "", expected_variants=None, request=None) -> dict:
        from apps.tenants.models import Tenant

        Tenant.objects.select_for_update().get(pk=category.tenant_id)
        category = Category.objects.select_for_update().get(pk=category.pk)
        _check(category, currency)
        rate = parse_rate(rate)
        source = category.currency
        variants = list(_variants(category).select_for_update(of=("self",)))
        ids = [variant.pk for variant in variants]
        if expected_variants is not None and int(expected_variants) != len(ids):
            raise CurrencyConversionError("Kategoriyadagi tovarlar soni o‘zgargan. Ko‘rib chiqishni yangilang.")
        blockers = _blockers(ids)
        if blockers:
            reasons = "; ".join(f"{row['count']} ta {row['reason']}" for row in blockers)
            raise CurrencyConversionError(f"Bu tovarlarning puli boshqa yozuvlarga bog‘langan ({reasons}). Valyutani almashtirib bo‘lmaydi.")
        value_before = _stock_value(ids)

        for variant in variants:
            variant.price_partner = _convert(variant.price_partner, source, rate)
            variant.price_min = _convert(variant.price_min, source, rate)
            variant.price_recommended = _convert(variant.price_recommended, source, rate)
            variant.save(update_fields=["price_partner", "price_min", "price_recommended"])

        def convert_rows(model, fields, rows):
            changed = []
            for row in rows:
                for field in fields:
                    setattr(row, field, _convert(getattr(row, field), source, rate))
                changed.append(row)
            if changed:
                model.objects.bulk_update(changed, fields, batch_size=500)
            return len(changed)

        batches = convert_rows(StockBatch, ["cost_price"], StockBatch.objects.filter(product_variant_id__in=ids).exclude(cost_price=None))
        stocks = convert_rows(Stock, ["last_cost_price"], Stock.objects.filter(product_variant_id__in=ids).exclude(last_cost_price=None))
        movements = convert_rows(StockMovement, ["cost_price"], StockMovement.objects.filter(product_variant_id__in=ids).exclude(cost_price=None))
        cards = convert_rows(VariantCard, ["price_transfer"], VariantCard.objects.filter(product_variant_id__in=ids).exclude(price_transfer=None))
        prices = convert_rows(
            PriceChange,
            ["old_partner", "old_min", "old_recommended", "new_partner", "new_min", "new_recommended", "cost_price"],
            PriceChange.objects.filter(product_variant_id__in=ids),
        )

        category.currency = currency
        category.save(update_fields=["currency"])
        for child in category.subcategories.all():
            child.currency = currency
            child.save(update_fields=["currency"])

        result = {
            "category": category.pk,
            "from": source,
            "to": currency,
            "rate": str(rate),
            "variants": len(ids),
            "batches": batches,
            "stocks": stocks,
            "movements": movements,
            "cards": cards,
            "price_history": prices,
            "stock_value_before": str(value_before),
            "stock_value_after": str(_stock_value(ids)),
        }
        AuditService.log(
            action=AuditAction.CATALOG_UPDATE,
            actor=actor,
            tenant=category.tenant,
            target_model="Category",
            target_id=str(category.pk),
            changes={"operation": "currency_conversion", **result, "reason": (reason or "").strip()[:255]},
            description=f"«{category.name}» valyutasi {source} → {currency}, 1 USD = {rate} UZS, {len(ids)} ta tovar",
            request=request,
        )
        return result
