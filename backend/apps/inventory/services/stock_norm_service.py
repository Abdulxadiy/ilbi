"""Stock norms (F-09): one product's minimum and delivery days, and the shop's planning rule.

Every change goes to the audit log with the product's name, so the owner can see who moved a
minimum and when. A product with neither field set keeps no row.
"""

from decimal import Decimal

from django.db import transaction

from apps.catalog.models import ProductVariant
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import StockNorm, StockPlanningSettings
from apps.inventory.services.stock_service import whole_pieces_error

UNCHANGED = object()


class StockNormError(Exception):
    pass


def planning_settings(tenant) -> StockPlanningSettings:
    """The shop's planning rule; an unsaved row with the defaults when none was saved."""
    try:
        return StockPlanningSettings.objects.get(tenant=tenant)
    except StockPlanningSettings.DoesNotExist:
        return StockPlanningSettings(tenant=tenant)


def norms_by_variant(tenant, variant_ids=None) -> dict:
    """``{variant_id: (min_quantity, lead_days)}`` for the products that set either."""
    rows = StockNorm.objects.filter(tenant=tenant)
    if variant_ids is not None:
        rows = rows.filter(product_variant_id__in=variant_ids)
    return {
        variant_id: (minimum, lead)
        for variant_id, minimum, lead in rows.values_list("product_variant_id", "min_quantity", "lead_days")
    }


def variant_label(variant) -> str:
    name = variant.product.name
    if variant.name and variant.name.lower() != "standart" and variant.name != name:
        return f"{name} ({variant.name})"
    return name


def _quantity_text(value) -> str:
    return "yo‘q" if value is None else f"{Decimal(value).normalize():f}"


class StockNormService:
    @staticmethod
    @transaction.atomic
    def set_norm(tenant, variant_id, *, actor, min_quantity=UNCHANGED, lead_days=UNCHANGED) -> StockNorm | None:
        """Set or clear one product's minimum and delivery days; returns the row (None when cleared)."""
        variant = (
            ProductVariant.objects.select_related("product").filter(tenant=tenant, pk=variant_id).first()
        )
        if variant is None:
            raise StockNormError("Tovar topilmadi.")
        if min_quantity is not UNCHANGED and min_quantity is not None:
            if min_quantity < 0:
                raise StockNormError("Minimal qoldiq manfiy bo‘lmaydi.")
            if message := whole_pieces_error(variant, min_quantity):
                raise StockNormError(message)
        row = StockNorm.objects.select_for_update().filter(tenant=tenant, product_variant=variant).first()
        old_min = row.min_quantity if row else None
        old_lead = row.lead_days if row else None
        new_min = old_min if min_quantity is UNCHANGED else min_quantity
        new_lead = old_lead if lead_days is UNCHANGED else lead_days
        if new_min is not None:
            new_min = Decimal(new_min).quantize(Decimal("0.001"))
        if (new_min, new_lead) == (old_min, old_lead):
            return row
        changes = {}
        if new_min != old_min:
            changes["min_quantity"] = {"old": None if old_min is None else str(old_min), "new": None if new_min is None else str(new_min)}
        if new_lead != old_lead:
            changes["lead_days"] = {"old": old_lead, "new": new_lead}
        if new_min is None and new_lead is None:
            if row:
                row.delete()
            row = None
        else:
            if row is None:
                row = StockNorm(tenant=tenant, product_variant=variant)
            row.min_quantity, row.lead_days, row.updated_by = new_min, new_lead, actor
            row.save()
        notes = []
        if "min_quantity" in changes:
            notes.append(f"minimal qoldiq {_quantity_text(old_min)} → {_quantity_text(new_min)} {variant.unit}")
        if "lead_days" in changes:
            notes.append(f"yetkazib berish {old_lead if old_lead is not None else 'umumiy'} → {new_lead if new_lead is not None else 'umumiy'} kun")
        AuditService.log(
            action=AuditAction.STOCK_NORM_UPDATE,
            actor=actor,
            tenant=tenant,
            target_model="ProductVariant",
            target_id=str(variant.pk),
            changes=changes,
            description=f"{variant_label(variant)}: " + "; ".join(notes),
        )
        return row

    @staticmethod
    @transaction.atomic
    def update_settings(tenant, *, actor, history_days=None, lead_days=None, cover_days=None) -> StockPlanningSettings:
        """Change the shop's planning rule; each change goes to the audit log."""
        row, _ = StockPlanningSettings.objects.select_for_update().get_or_create(tenant=tenant)
        labels = {
            "history_days": "o‘rtacha sotuv hisoblanadigan kunlar",
            "lead_days": "yetkazib berish kunlari",
            "cover_days": "buyurtma yetadigan kunlar",
        }
        changes, notes = {}, []
        for field, value in (("history_days", history_days), ("lead_days", lead_days), ("cover_days", cover_days)):
            if value is not None and value != getattr(row, field):
                changes[field] = {"old": getattr(row, field), "new": value}
                notes.append(f"{labels[field]}: {getattr(row, field)} → {value}")
                setattr(row, field, value)
        if not changes:
            return row
        row.updated_by = actor
        row.save()
        AuditService.log(
            action=AuditAction.STOCK_PLANNING_SETTINGS,
            actor=actor,
            tenant=tenant,
            target_model="StockPlanningSettings",
            target_id=str(tenant.pk),
            changes=changes,
            description="; ".join(notes),
        )
        return row
