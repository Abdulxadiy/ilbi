"""Creating, changing and removing the shop's promotions (F-11).

Every change goes to the audit log. A promotion a receipt already used can be stopped
(``is_active`` off) or edited but not deleted, so its results stay readable; the receipts
keep what they got either way (apps.sales.promotions).
"""

from datetime import date
from decimal import Decimal

from django.db import connection, transaction

from apps.catalog.models import Category, ProductVariant
from apps.core import event_clock
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.sales import promotions as promos
from apps.sales.models import Promotion, Sale

MAX_UNITS = 1000
GIFT_FIELDS = ("buy_variant", "buy_quantity", "gift_variant", "gift_quantity", "times_per_receipt")
PERCENT_FIELDS = ("percent", "scope", "category", "min_total")
FIELDS = ("name", "kind", "is_active", "starts_on", "ends_on", *GIFT_FIELDS, *PERCENT_FIELDS)
LABELS = {
    "name": "nomi", "kind": "turi", "is_active": "holati", "starts_on": "boshlanishi", "ends_on": "tugashi",
    "buy_variant": "olinadigan tovar", "buy_quantity": "olinadigan soni", "gift_variant": "sovg‘a tovar",
    "gift_quantity": "sovg‘a soni", "times_per_receipt": "bir chekda necha marta", "percent": "foiz",
    "scope": "qaysi tovarlarga", "category": "kategoriya", "min_total": "eng kam chek summasi",
    "variants": "tanlangan tovarlar",
}


# Each promotion's results, read from the receipts' own JSON (Postgres: the list lives on the server only).
STATS_SQL = """
SELECT (item->>'id')::bigint, COUNT(DISTINCT s.id),
       COALESCE(SUM((item->>'off')::numeric), 0),
       COALESCE(SUM(NULLIF(item->>'free_quantity', '')::numeric), 0)
FROM sales_sale s
CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s.receipt_snapshot->'promotion'->'items') = 'array'
         THEN s.receipt_snapshot->'promotion'->'items' ELSE '[]'::jsonb END
) AS item
WHERE s.tenant_id = %s AND s.status <> %s AND s.receipt_snapshot ? 'promotion'
  AND (item->>'id')::bigint = ANY(%s)
GROUP BY 1
"""


class PromotionServiceError(Exception):
    pass


def _value(value):
    if isinstance(value, (ProductVariant, Category)):
        return value.pk
    if isinstance(value, (date, Decimal)):
        return str(value)
    return value


class PromotionService:
    @staticmethod
    def _variant(tenant, value, what):
        if value is None:
            raise PromotionServiceError(f"{what}ni tanlang.")
        variant = value if isinstance(value, ProductVariant) else ProductVariant.objects.filter(pk=value).first()
        if variant is None or variant.tenant_id != tenant.pk or not variant.is_active:
            raise PromotionServiceError(f"{what} topilmadi yoki arxivda.")
        if variant.currency != Sale.CURRENCY_UZS:
            raise PromotionServiceError(f"{what} so‘mda sotiladigan tovar bo‘lishi kerak: aksiyalar faqat so‘mdagi chekka beriladi.")
        return variant

    @classmethod
    def _clean(cls, tenant, data: dict, variants) -> tuple[dict, list | None]:
        """The promotion's fields after the rules below, and its product list (None: not a product list)."""
        name = (data.get("name") or "").strip()
        if not name:
            raise PromotionServiceError("Aksiya nomini yozing.")
        if len(name) > 120:
            raise PromotionServiceError("Aksiya nomi 120 belgidan oshmasin.")
        kind = data.get("kind")
        if kind not in promos.KINDS:
            raise PromotionServiceError("Aksiya turi «N + M sovg‘a» yoki «foizli chegirma» bo‘lishi kerak.")
        starts_on, ends_on = data.get("starts_on"), data.get("ends_on")
        if starts_on and ends_on and ends_on < starts_on:
            raise PromotionServiceError("Tugash sanasi boshlanish sanasidan oldin bo‘lmasin.")
        clean = {"name": name, "kind": kind, "is_active": bool(data.get("is_active", True)),
                 "starts_on": starts_on, "ends_on": ends_on}
        for field in (*GIFT_FIELDS, *PERCENT_FIELDS):
            clean[field] = None
        clean["scope"] = promos.SCOPE_ALL
        chosen = None
        if kind == promos.GIFT:
            clean["buy_variant"] = cls._variant(tenant, data.get("buy_variant"), "Olinadigan tovar")
            clean["gift_variant"] = cls._variant(tenant, data.get("gift_variant"), "Sovg‘a tovar")
            for field, what in (("buy_quantity", "Olinadigan soni"), ("gift_quantity", "Sovg‘a soni")):
                value = data.get(field)
                if not isinstance(value, int) or not 1 <= value <= MAX_UNITS:
                    raise PromotionServiceError(f"{what} 1 dan {MAX_UNITS} gacha butun son bo‘lsin.")
                clean[field] = value
            times = data.get("times_per_receipt")
            if times is not None and (not isinstance(times, int) or not 1 <= times <= MAX_UNITS):
                raise PromotionServiceError(f"Bir chekda necha marta: 1 dan {MAX_UNITS} gacha yoki bo‘sh (cheksiz).")
            clean["times_per_receipt"] = times
        else:
            percent = data.get("percent")
            if percent is None or not Decimal("0") < Decimal(str(percent)) < promos.HUNDRED:
                raise PromotionServiceError("Chegirma foizi 0 dan katta va 100 dan kichik bo‘lsin.")
            clean["percent"] = Decimal(str(percent)).quantize(Decimal("0.01"))
            scope = data.get("scope") or promos.SCOPE_ALL
            if scope not in (promos.SCOPE_ALL, promos.SCOPE_CATEGORY, promos.SCOPE_PRODUCTS):
                raise PromotionServiceError("Qaysi tovarlarga: hammasi, kategoriya yoki tanlangan tovarlar.")
            clean["scope"] = scope
            if scope == promos.SCOPE_CATEGORY:
                category = data.get("category")
                category = category if isinstance(category, Category) else Category.objects.filter(pk=category).first()
                if category is None or category.tenant_id != tenant.pk:
                    raise PromotionServiceError("Kategoriyani tanlang.")
                clean["category"] = category
            if scope == promos.SCOPE_PRODUCTS:
                ids = sorted({int(value) for value in variants or []})
                if not ids:
                    raise PromotionServiceError("Aksiyadagi tovarlarni tanlang.")
                if len(ids) > promos.MAX_PRODUCTS:
                    raise PromotionServiceError(f"Bitta aksiyada ko‘pi bilan {promos.MAX_PRODUCTS} ta tovar bo‘ladi.")
                found = list(ProductVariant.objects.filter(
                    tenant=tenant, pk__in=ids, is_active=True, product__category__currency=Sale.CURRENCY_UZS,
                ))
                if len(found) != len(ids):
                    raise PromotionServiceError("Tanlangan tovarlarning ayrimi topilmadi, arxivda yoki so‘mda sotilmaydi.")
                chosen = found
            min_total = data.get("min_total")
            if min_total is not None and Decimal(str(min_total)) <= 0:
                raise PromotionServiceError("Eng kam chek summasi 0 dan katta bo‘lsin yoki bo‘sh qoldiring.")
            clean["min_total"] = min_total
        return clean, chosen

    @staticmethod
    def _check_running(tenant, promotion):
        today = event_clock.localdate()
        if not promotion.is_active or (promotion.ends_on is not None and promotion.ends_on < today):
            return
        running = Promotion.objects.filter(tenant=tenant, is_active=True).exclude(ends_on__lt=today).exclude(pk=promotion.pk)
        if running.count() >= promos.MAX_RUNNING:
            raise PromotionServiceError(
                f"Bir vaqtda ko‘pi bilan {promos.MAX_RUNNING} ta aksiya yoqilgan bo‘ladi: eskilarini to‘xtating."
            )

    @staticmethod
    def _audit(promotion, actor, changes, description):
        AuditService.log(
            action=AuditAction.PROMOTION_CHANGE, actor=actor, tenant=promotion.tenant, target_model="Promotion",
            target_id=str(promotion.pk), changes=changes, description=description,
        )

    @classmethod
    @transaction.atomic
    def create(cls, tenant, *, actor, data: dict, variants=None) -> Promotion:
        clean, chosen = cls._clean(tenant, data, variants)
        promotion = Promotion(tenant=tenant, created_by=actor, updated_by=actor, **clean)
        cls._check_running(tenant, promotion)
        promotion.save()
        if chosen is not None:
            promotion.variants.set(chosen)
        cls._audit(
            promotion, actor, {field: {"old": None, "new": _value(clean[field])} for field in FIELDS if clean[field] is not None},
            f"Aksiya yaratildi: «{promotion.name}»",
        )
        return promotion

    @classmethod
    @transaction.atomic
    def update(cls, promotion: Promotion, *, actor, data: dict, variants=None) -> Promotion:
        promotion = Promotion.objects.select_for_update().get(pk=promotion.pk)
        current = {field: getattr(promotion, field) for field in FIELDS}
        merged = {**current, **data}
        old_ids = sorted(promotion.variants.values_list("pk", flat=True))
        clean, chosen = cls._clean(promotion.tenant, merged, variants if variants is not None else old_ids)
        changes = {
            field: {"old": _value(current[field]), "new": _value(clean[field])}
            for field in FIELDS if _value(current[field]) != _value(clean[field])
        }
        new_ids = sorted(variant.pk for variant in chosen) if chosen is not None else []
        if new_ids != old_ids:
            changes["variants"] = {"old": old_ids, "new": new_ids}
        if not changes:
            return promotion
        for field, value in clean.items():
            setattr(promotion, field, value)
        promotion.updated_by = actor
        cls._check_running(promotion.tenant, promotion)
        promotion.save()
        promotion.variants.set(chosen or [])
        cls._audit(
            promotion, actor, changes,
            f"Aksiya o‘zgartirildi: «{promotion.name}» — " + ", ".join(LABELS[field] for field in changes),
        )
        return promotion

    @classmethod
    @transaction.atomic
    def delete(cls, promotion: Promotion, *, actor):
        if cls.stats(promotion.tenant, [promotion.pk]).get(promotion.pk, {}).get("receipts"):
            raise PromotionServiceError(
                "Bu aksiya cheklarda ishlatilgan: natijasi ko‘rinib tursin uchun o‘chirilmaydi. Uni to‘xtating."
            )
        cls._audit(promotion, actor, {"deleted": {"old": promotion.name, "new": None}}, f"Aksiya o‘chirildi: «{promotion.name}»")
        promotion.delete()

    @staticmethod
    def stats(tenant, ids) -> dict:
        """Receipts (not voided) that used each promotion, what came off and how many units were gifts."""
        ids = [int(pk) for pk in ids]
        if not ids:
            return {}
        with connection.cursor() as cursor:
            cursor.execute(STATS_SQL, [tenant.pk, Sale.STATUS_VOIDED, ids])
            return {
                row[0]: {"receipts": row[1], "off": Decimal(row[2]).quantize(Decimal("0.01")),
                         "free_quantity": Decimal(row[3]).quantize(Decimal("0.001"))}
                for row in cursor.fetchall()
            }
