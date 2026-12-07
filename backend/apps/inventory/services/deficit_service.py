import logging
from decimal import Decimal
from datetime import timedelta
from django.utils import timezone
from django.db.models import Sum, DecimalField, Q

from apps.sales.models import Sale, SaleItem
from apps.sales.quantities import effective_quantity_expression
from apps.catalog.models import ProductVariant
from apps.tg_bot.formatting import escape_html

logger = logging.getLogger(__name__)


class DeficitService:
    """
    Identifies short product variants by two rules:
      1. A product with its own minimum (F-09, ``StockNorm.min_quantity``) is short when its
         stock is at or below that minimum, whatever it sold.
      2. Every other product follows the general rule: sold ``threshold_sales`` (10) or more
         in the last 30 days, and ``threshold_stock`` (5) or fewer left.
    A new intake that lifts the stock above the line takes the product off the list.
    """

    DEFAULT_SALES_THRESHOLD = Decimal('10')
    DEFAULT_STOCK_THRESHOLD = Decimal('5')
    RULE_MINIMUM = "minimum"
    RULE_GENERAL = "general"

    @classmethod
    def get_deficit_variants(
        cls,
        tenant,
        threshold_sales: Decimal = DEFAULT_SALES_THRESHOLD,
        threshold_stock: Decimal = DEFAULT_STOCK_THRESHOLD,
        search_query: str = None,
    ) -> list[dict]:
        from apps.inventory.services.stock_norm_service import norms_by_variant

        thirty_days_ago = timezone.now() - timedelta(days=30)

        valid_sale_statuses = [
            Sale.STATUS_COMPLETED,
            Sale.STATUS_PARTIALLY_VOIDED,
            Sale.STATUS_B2B_ACCEPTED,
            Sale.STATUS_B2B_PARTIALLY_ACCEPTED,
            Sale.STATUS_B2B_RETURN_PENDING,
        ]
        # 1. Aggregate effective sold quantities per product_variant over the last 30 days
        sales_qs = (
            SaleItem.objects.filter(
                sale__tenant=tenant,
                sale__created_at__gte=thirty_days_ago,
                sale__status__in=valid_sale_statuses,
            )
            .values("product_variant_id")
            .annotate(
                total_sold=Sum(
                    effective_quantity_expression(),
                    output_field=DecimalField(max_digits=14, decimal_places=3),
                )
            )
        )
        sold_map = {row["product_variant_id"]: row["total_sold"] or Decimal("0") for row in sales_qs}
        minimums = {
            variant_id: minimum
            for variant_id, (minimum, _) in norms_by_variant(tenant).items()
            if minimum is not None
        }
        # A product with its own minimum leaves the general rule.
        variant_ids = set(minimums) | {
            variant_id for variant_id, sold in sold_map.items()
            if sold >= threshold_sales and variant_id not in minimums
        }
        if not variant_ids:
            return []

        # 2. Fetch active ProductVariants
        variants_qs = (
            ProductVariant.objects.filter(
                id__in=variant_ids,
                tenant=tenant,
                is_active=True,
                product__is_active=True,
            )
            .select_related("product", "product__category", "stock")
            .order_by("product__name", "name")
        )

        if search_query:
            q = search_query.strip()
            variants_qs = variants_qs.filter(
                Q(product__name__icontains=q)
                | Q(name__icontains=q)
                | Q(code__icontains=q)
                | Q(barcode__icontains=q)
                | Q(sku__icontains=q)
            )

        deficit_list = []
        for variant in variants_qs:
            stock_obj = getattr(variant, "stock", None)
            current_qty = stock_obj.quantity if stock_obj else Decimal("0.000")
            minimum = minimums.get(variant.id)
            line = threshold_stock if minimum is None else minimum

            if current_qty <= line:
                sold_qty = sold_map.get(variant.id, Decimal("0.000"))
                gap = max(Decimal("0.000"), line - current_qty)
                is_out_of_stock = current_qty <= Decimal("0.000")

                full_name = variant.product.name
                if variant.name and variant.name.lower() != "standart":
                    full_name = f"{variant.product.name} ({variant.name})"

                if is_out_of_stock:
                    label = f"Tugagan (0 {variant.unit})"
                elif minimum is not None:
                    label = f"Minimal qoldiqdan kam ({_number(current_qty)} / {_number(minimum)} {variant.unit})"
                else:
                    label = f"Kam qolgan ({_number(current_qty)} {variant.unit})"

                deficit_list.append({
                    "id": variant.id,
                    "product_variant_id": variant.id,
                    "product_id": variant.product.id,
                    "product_name": variant.product.name,
                    "variant_name": variant.name,
                    "full_name": full_name,
                    "code": variant.code or "",
                    "barcode": variant.barcode or "",
                    "sku": variant.sku or "",
                    "category_id": variant.product.category_id,
                    "category_name": variant.product.category.name if variant.product.category else "",
                    "unit": variant.unit or "dona",
                    "currency": getattr(variant, "currency", "UZS"),
                    "total_sold_last_month": float(sold_qty),
                    "current_stock": float(current_qty),
                    "threshold_stock": float(line),
                    "min_quantity": None if minimum is None else float(minimum),
                    "rule": cls.RULE_GENERAL if minimum is None else cls.RULE_MINIMUM,
                    "deficit_gap": float(gap),
                    "status": "out_of_stock" if is_out_of_stock else "critical",
                    "status_label": label,
                })

        # Sort: first items with lowest stock, then highest 30-day sales
        deficit_list.sort(key=lambda item: (item["current_stock"], -item["total_sold_last_month"]))
        return deficit_list

    @classmethod
    def format_telegram_deficit_report(cls, tenant, deficit_items: list[dict]) -> str:
        now_str = timezone.localtime().strftime("%Y-%m-%d | %H:%M")
        lines = [
            "⚠️ <b>KAMAYIB QOLGAN TOVARLAR (DEFITSIT HISOBOTI)</b>",
            f"🏢 <b>Do'kon:</b> {escape_html(tenant.name)}",
            f"📅 <b>Sana:</b> {now_str}",
            "🔍 <b>Mezon:</b> minimal qoldiq qo‘yilgan tovar shu chegaraga tushganda; qolganlari so‘nggi 30 kunda 10+ sotilib, ≤5 qolganda",
            "",
        ]

        if not deficit_items:
            lines.extend([
                "✅ <b>Kamchilik tovarlar mavjud emas!</b>",
                "Talabgir tovarlar va minimal qoldiq qo‘yilgan tovarlar yetarli.",
            ])
            return "\n".join(lines)

        lines.append(f"📦 <b>KAMCHILIK TOVARLAR (Jami: {len(deficit_items)} ta):</b>")
        lines.append("")

        for idx, item in enumerate(deficit_items[:25], start=1):
            name = item["full_name"]
            code_str = f" | Kod: <code>{escape_html(item['code'])}</code>" if item.get("code") else ""
            sold = item["total_sold_last_month"]
            stock = item["current_stock"]
            unit = item["unit"]

            if stock <= 0:
                stock_str = f"🚨 <b>0 {escape_html(unit)}</b> (Tugagan!)"
            else:
                stock_str = f"⚠️ <b>{_number(stock)} {escape_html(unit)}</b> qolgan"

            lines.append(f"<b>{idx}. {escape_html(name)}</b>{code_str}")
            if item.get("min_quantity") is not None:
                lines.append(f"   • Minimal qoldiq: <code>{_number(item['min_quantity'])} {escape_html(unit)}</code>")
            lines.append(f"   • 30 kundagi sotuv: <code>{_number(sold)} {escape_html(unit)}</code>")
            lines.append(f"   • Ombordagi qoldiq: {stock_str}")
            lines.append("")

        if len(deficit_items) > 25:
            lines.append(f"<i>...va yana {len(deficit_items) - 25} ta kamchilik tovarlar mavjud.</i>")
            lines.append("")

        lines.append("💡 <i>Kirim qilinib, qoldiq chegaradan oshgach, tovar bu ro'yxatdan avtomatik chiqadi. Buyurtma miqdorini “Ombor tahlili → Buyurtma tavsiyasi”da ko‘ring.</i>")
        return "\n".join(lines)


def _number(value) -> str:
    """A quantity without trailing zeros: 5, 2.5, 0.125."""
    text = f"{Decimal(str(value)).normalize():f}"
    return text
