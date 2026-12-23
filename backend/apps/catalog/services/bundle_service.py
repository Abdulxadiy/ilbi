"""Bundles (F-12): a bundle's recipe, and how many of it the shop could make right now.

A bundle is an ordinary product whose stock is made rather than bought: the components leave
stock and the bundle arrives, with the value that came with them (see ``BundleRecipe`` and
``apps.inventory.services.bundle_service``). This module owns the recipe itself: writing it,
checking it, and saying what the shop could assemble from what it holds.

Recipes are cloud records, like price history: a desktop reads and writes them live.
"""

from decimal import Decimal

from django.conf import settings
from django.db import transaction

from apps.catalog.models import BundleRecipe, BundleRecipeLine, ProductVariant
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService

ZERO = Decimal("0")
MAX_LINES = 50
# What a recipe may ask for: enough for a pallet of anything, far short of the column's limit.
MAX_QUANTITY = Decimal("100000")
PERMISSION = "catalog.change_product"
VIEW_PERMISSION = "catalog.view_product"


class BundleServiceError(Exception):
    """The recipe cannot be saved as sent. The message is for the user."""


class BundleConflict(BundleServiceError):
    """The recipe changed after the document was written; ``revision`` is what it is now."""

    def __init__(self, message, revision):
        super().__init__(message)
        self.revision = revision


def _local():
    return bool(getattr(settings, "DESKTOP_MODE", False))


def recipes_of(tenant, variant_ids=None):
    """Active and stopped recipes of this shop, with their lines, by bundle variant id."""
    rows = BundleRecipe.objects.filter(tenant=tenant).select_related(
        "product_variant__product__category", "updated_by",
    ).prefetch_related("lines__product_variant__product__category")
    if variant_ids is not None:
        rows = rows.filter(product_variant_id__in=list(variant_ids))
    return {row.product_variant_id: row for row in rows}


def recipe_for(tenant, variant_id):
    """The bundle's recipe, or None. Only an active recipe can be assembled."""
    return recipes_of(tenant, [variant_id]).get(int(variant_id))


def components_of(recipe):
    """``[(variant, quantity per bundle)]`` in the recipe's own order."""
    return [(line.product_variant, line.quantity) for line in recipe.lines.all()]


def foreign_currency(bundle, components):
    """The first component priced in another currency than the bundle, or None.

    A bundle takes its cost from its components, so dollars would be added to so'm."""
    return next((variant for variant in components if variant.currency != bundle.currency), None)


def currency_error(bundle, variant):
    return (
        f"«{variant}» va «{bundle}» narxi har xil valyutada (so‘m va dollar): to‘plam tannarxi noto‘g‘ri "
        "chiqadi. Ikkalasi bir xil valyutadagi kategoriyada bo‘lsin."
    )


def buildable(tenant, recipe, stock=None):
    """How many whole bundles the shop's stock covers right now (0 when any component is short)."""
    from apps.inventory.models import Stock

    lines = list(recipe.lines.all())
    if not lines:
        return 0
    if stock is None:
        stock = dict(
            Stock.objects.filter(
                tenant=tenant, product_variant_id__in=[line.product_variant_id for line in lines],
            ).values_list("product_variant_id", "quantity")
        )
    counts = []
    for line in lines:
        held = stock.get(line.product_variant_id) or ZERO
        counts.append(int(held // line.quantity) if line.quantity > 0 else 0)
    return max(0, min(counts))


def stock_of(tenant, variant_ids):
    from apps.inventory.models import Stock

    return dict(
        Stock.objects.filter(tenant=tenant, product_variant_id__in=list(variant_ids))
        .values_list("product_variant_id", "quantity")
    )


class BundleService:
    @staticmethod
    def _variant(tenant, variant_id, what):
        row = (
            ProductVariant.objects.filter(tenant=tenant, pk=variant_id)
            .select_related("product__category")
            .first()
        )
        if row is None:
            raise BundleServiceError(f"{what} topilmadi.")
        return row

    @classmethod
    def _check_lines(cls, tenant, bundle, lines):
        """The components, read and checked; returns ``[(variant, quantity)]`` in order."""
        if not lines:
            raise BundleServiceError("To‘plam tarkibida kamida bitta tovar bo‘lishi kerak.")
        if len(lines) > MAX_LINES:
            raise BundleServiceError(f"To‘plam tarkibi {MAX_LINES} qatordan oshmasin.")
        # The other direction of the rule below: this product must not already be a part of a bundle.
        outer = (
            BundleRecipeLine.objects.filter(recipe__tenant=tenant, product_variant=bundle)
            .select_related("recipe__product_variant__product")
            .first()
        )
        if outer is not None:
            raise BundleServiceError(
                f"«{bundle}» allaqachon «{outer.recipe.product_variant}» to‘plami tarkibida: "
                "to‘plam ichiga to‘plam qo‘shilmaydi."
            )
        seen, checked = set(), []
        for index, line in enumerate(lines, start=1):
            variant_id = line.get("product_variant")
            variant_id = getattr(variant_id, "pk", variant_id)
            if variant_id in seen:
                raise BundleServiceError(f"{index}-qator: bu tovar tarkibda allaqachon bor. Miqdorini birlashtiring.")
            seen.add(variant_id)
            if int(variant_id) == bundle.pk:
                raise BundleServiceError("To‘plam o‘z tarkibiga kira olmaydi.")
            variant = cls._variant(tenant, variant_id, f"{index}-qatordagi tovar")
            # No bundle inside a bundle: assembling one would have to assemble the other first,
            # and nothing in the shop's stock would say which it was.
            if BundleRecipe.objects.filter(tenant=tenant, product_variant_id=variant.pk).exists():
                raise BundleServiceError(f"«{variant}» ham to‘plam: to‘plam ichiga to‘plam qo‘shilmaydi.")
            if foreign_currency(bundle, [variant]):
                raise BundleServiceError(currency_error(bundle, variant))
            quantity = Decimal(str(line.get("quantity")))
            if quantity <= 0:
                raise BundleServiceError(f"{index}-qator: miqdor 0 dan katta bo‘lsin.")
            if quantity > MAX_QUANTITY:
                raise BundleServiceError(f"{index}-qator: miqdor juda katta.")
            if variant.unit == "dona" and quantity != quantity.to_integral_value():
                raise BundleServiceError(f"{index}-qator: «{variant}» dona tovar, miqdori butun son bo‘lsin.")
            checked.append((variant, quantity))
        return checked

    @staticmethod
    def _write_lines(recipe, checked):
        recipe.lines.all().delete()
        BundleRecipeLine.objects.bulk_create([
            BundleRecipeLine(recipe=recipe, position=index, product_variant=variant, quantity=quantity)
            for index, (variant, quantity) in enumerate(checked, start=1)
        ])

    @staticmethod
    def _described(checked):
        return [{"variant": variant.pk, "name": str(variant), "quantity": str(quantity)} for variant, quantity in checked]

    @classmethod
    @transaction.atomic
    def create(cls, tenant, *, actor, variant_id, lines, note="", is_active=True):
        if _local():
            raise BundleServiceError("To‘plam tarkibi jonli serverda saqlanadi.")
        bundle = cls._variant(tenant, variant_id, "To‘plam tovari")
        if BundleRecipe.objects.filter(tenant=tenant, product_variant=bundle).exists():
            raise BundleServiceError(f"«{bundle}» uchun tarkib allaqachon kiritilgan.")
        checked = cls._check_lines(tenant, bundle, lines)
        recipe = BundleRecipe.objects.create(
            tenant=tenant, product_variant=bundle, is_active=bool(is_active),
            note=(note or "").strip()[:255], created_by=actor, updated_by=actor,
        )
        cls._write_lines(recipe, checked)
        cls._log(recipe, actor, "create", {"lines": cls._described(checked), "is_active": recipe.is_active})
        return recipe

    @classmethod
    @transaction.atomic
    def update(cls, recipe, *, actor, lines=None, note=None, is_active=None):
        if _local():
            raise BundleServiceError("To‘plam tarkibi jonli serverda saqlanadi.")
        recipe = BundleRecipe.objects.select_for_update().get(pk=recipe.pk)
        changes = {}
        if lines is not None:
            checked = cls._check_lines(recipe.tenant, recipe.product_variant, lines)
            cls._write_lines(recipe, checked)
            changes["lines"] = cls._described(checked)
        if note is not None and note.strip()[:255] != recipe.note:
            changes["note"] = note.strip()[:255]
            recipe.note = changes["note"]
        if is_active is not None and bool(is_active) != recipe.is_active:
            changes["is_active"] = bool(is_active)
            recipe.is_active = changes["is_active"]
        if not changes:
            return recipe
        # Only a change to what moves makes a written draft out of date; a name or a stop does not.
        if "lines" in changes:
            recipe.revision += 1
            changes["revision"] = recipe.revision
        recipe.updated_by = actor
        recipe.save()
        cls._log(recipe, actor, "update", changes)
        return recipe

    @classmethod
    @transaction.atomic
    def delete(cls, recipe, *, actor):
        """A recipe a document has used is stopped, not deleted: the documents still name it."""
        if _local():
            raise BundleServiceError("To‘plam tarkibi jonli serverda saqlanadi.")
        from apps.inventory.models import WarehouseDocument, WarehouseDocumentLine

        used = WarehouseDocumentLine.objects.filter(
            document__tenant=recipe.tenant,
            document__kind__in=WarehouseDocument.BUNDLE_KINDS,
            document__status=WarehouseDocument.STATUS_COMPLETED,
            product_variant_id=recipe.product_variant_id,
        ).exists()
        if used:
            raise BundleServiceError(
                "Bu to‘plam hujjatlarda ishlatilgan: tarkibni o‘chirib bo‘lmaydi, to‘xtatib qo‘ying."
            )
        name = str(recipe.product_variant)
        cls._log(recipe, actor, "delete", {"name": name})
        recipe.delete()

    @staticmethod
    def _log(recipe, actor, what, changes):
        AuditService.log(
            action=AuditAction.BUNDLE_RECIPE_CHANGE,
            actor=actor,
            tenant=recipe.tenant,
            target_model="BundleRecipe",
            target_id=str(recipe.pk),
            changes={"what": what, "bundle": recipe.product_variant_id, **changes},
            description=f"«{recipe.product_variant}» to‘plami tarkibi: {what}",
        )
