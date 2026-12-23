"""Assembling a bundle and taking one apart (F-12).

A bundle is an ordinary product whose stock is made rather than bought. Two documents move
it, and both are ordinary warehouse documents with one line — the bundle and how many:

* ``assemble``: the recipe's components leave stock, the bundle arrives with their value.
* ``disassemble``: the bundle leaves stock, the components arrive with its value, split
  between them in proportion to what each is worth.

Nothing is lost or gained either way, so these are not write-offs: the shop's inventory is
worth the same before and after, and the movements have their own types so a stock report
can show them apart from goods that really left (see ``StockMovement.TYPE_BUNDLE_OUT``).

Completing is refused when the recipe changed after the draft was written: the line keeps
the revision it was written against, so nobody moves goods they did not see.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.utils import timezone

from apps.catalog.services.bundle_service import (
    BundleConflict,
    components_of,
    currency_error,
    foreign_currency,
    recipe_for,
)
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import Stock, WarehouseDocument

CENT = Decimal("0.01")
# Quantities are kept to three places everywhere in the shop; a recipe's quantity times a
# count would otherwise carry six, and the same number would read differently in two places.
STEP = Decimal("0.001")
ZERO = Decimal("0")


class BundleDocumentError(Exception):
    """The bundle document cannot be written or completed. The message is for the user."""


def _money(value):
    return (value or ZERO).quantize(CENT, rounding=ROUND_HALF_UP)


def _qty(value):
    return value.quantize(STEP, rounding=ROUND_HALF_UP)


def check_line(tenant, variant, quantity, label):
    """The recipe a bundle document's line needs, checked. Returns ``(recipe, components)``.

    Both kinds need the same thing — an active recipe with components; which way the goods
    move is decided at completion.
    """
    if quantity != quantity.to_integral_value():
        raise BundleDocumentError(f"{label}: to‘plam soni butun son bo‘lsin.")
    recipe = recipe_for(tenant, variant.pk)
    if recipe is None:
        raise BundleDocumentError(f"{label}: «{variant}» to‘plam emas — avval uning tarkibini kiriting.")
    if not recipe.is_active:
        raise BundleDocumentError(f"{label}: «{variant}» to‘plami to‘xtatilgan.")
    components = components_of(recipe)
    if not components:
        raise BundleDocumentError(f"{label}: «{variant}» tarkibi bo‘sh.")
    # A product can move to a category of the other currency after the recipe was written.
    foreign = foreign_currency(variant, [component for component, _ in components])
    if foreign is not None:
        raise BundleDocumentError(currency_error(variant, foreign))
    return recipe, components


def plan(tenant, variant, quantity):
    """What the document would move: ``[{variant, name, quantity, unit, stock}]`` of the
    components, so a draft can be shown before anything is written."""
    recipe, components = check_line(tenant, variant, quantity, "To‘plam")
    held = dict(
        Stock.objects.filter(
            tenant=tenant, product_variant_id__in=[component.pk for component, _ in components]
        ).values_list("product_variant_id", "quantity")
    )
    rows = []
    for component, per_bundle in components:
        rows.append({
            "variant": component.pk,
            "name": str(component),
            "unit": component.unit,
            "per_bundle": str(_qty(per_bundle)),
            "quantity": str(_qty(per_bundle * quantity)),
            "stock": str(held.get(component.pk) or ZERO),
        })
    return {"revision": recipe.revision, "components": rows}


def _share(total_value, weights, count):
    """``total_value`` split across ``count`` components by ``weights``, to the last cent.

    Every component must get something, and the parts must add up to exactly what the
    bundle was worth, so the shop's inventory does not drift by a cent per disassembly.
    """
    if total_value is None:
        return [None] * count
    weight_total = sum(weights)
    if weight_total <= 0:
        # Nothing known about what the parts are worth: split the value evenly.
        weights = [Decimal("1")] * count
        weight_total = Decimal(count)
    parts, used = [], ZERO
    for index, weight in enumerate(weights):
        if index == count - 1:
            parts.append(_money(total_value - used))
            break
        # Rounding up several small parts must not leave the last one below zero.
        part = min(_money(total_value * weight / weight_total), total_value - used)
        used += part
        parts.append(part)
    return parts


@transaction.atomic
def complete(document, *, user):
    """Move the stock a bundle document describes, and record what moved."""
    from .document_service import (
        WarehouseDocumentError,
        WarehouseDocumentService,
        consumed_cost,
        _user_message,
    )
    from .stock_service import StockService, StockServiceError

    document = WarehouseDocumentService._locked(document)
    lines = list(document.lines.select_related("product_variant", "product_variant__product"))
    if len(lines) != 1:
        raise WarehouseDocumentError("To‘plam hujjatida bitta qator bo‘ladi: to‘plam va soni.")
    line = lines[0]
    bundle, count = line.product_variant, line.quantity
    label = f"To‘plam ({bundle})"
    try:
        recipe, components = check_line(document.tenant, bundle, count, label)
    except BundleDocumentError as exc:
        raise WarehouseDocumentError(str(exc)) from None
    if line.bundle_revision is not None and line.bundle_revision != recipe.revision:
        raise BundleConflict(
            f"{label}: tarkib o‘zgargan. Hujjatni yangi tarkib bilan qaytadan ko‘rib chiqing.",
            recipe.revision,
        )

    assembling = document.kind == WarehouseDocument.KIND_ASSEMBLE
    note = f"Hujjat {document.display_number} | {document.get_kind_display()}: {bundle}"
    parts = []
    try:
        if assembling:
            consumed = ZERO
            known = True
            for component, per_bundle in components:
                moved = _qty(per_bundle * count)
                movement = StockService.bundle_out(
                    tenant=document.tenant, product_variant=component, quantity=moved,
                    created_by=user, note=note,
                )
                unit = consumed_cost(movement)
                value = _money(moved * unit) if unit is not None else None
                if value is None:
                    known = False
                else:
                    consumed += value
                parts.append({
                    "variant": component.pk, "name": str(component), "unit": component.unit,
                    "quantity": str(moved), "cost": str(value) if value is not None else None,
                    "movement": str(movement.pk),
                })
            unit_cost = _money(consumed / count) if known and count else None
            made = StockService.bundle_in(
                tenant=document.tenant, product_variant=bundle, quantity=count,
                created_by=user, cost_price=unit_cost, note=note,
            )
            line.movement, line.cost_price = made, unit_cost
        else:
            taken = StockService.bundle_out(
                tenant=document.tenant, product_variant=bundle, quantity=count,
                created_by=user, note=note, batch_id=line.batch_id,
            )
            unit_cost = consumed_cost(taken)
            total_value = _money(count * unit_cost) if unit_cost is not None else None
            # Each component's share of what the bundle was worth follows what it is worth
            # on its own, so a cheap part never comes back carrying the bundle's whole value.
            costs = dict(
                Stock.objects.filter(
                    tenant=document.tenant,
                    product_variant_id__in=[component.pk for component, _ in components],
                ).values_list("product_variant_id", "last_cost_price")
            )
            weights = [
                _qty(per_bundle * count) * (costs.get(component.pk) or ZERO)
                for component, per_bundle in components
            ]
            shares = _share(total_value, weights, len(components))
            for (component, per_bundle), value in zip(components, shares, strict=True):
                moved = _qty(per_bundle * count)
                per_unit = _money(value / moved) if value is not None and moved else None
                movement = StockService.bundle_in(
                    tenant=document.tenant, product_variant=component, quantity=moved,
                    created_by=user, cost_price=per_unit, note=note,
                )
                parts.append({
                    "variant": component.pk, "name": str(component), "unit": component.unit,
                    "quantity": str(moved), "cost": str(value) if value is not None else None,
                    "movement": str(movement.pk),
                })
            line.movement, line.cost_price = taken, unit_cost
    except StockServiceError as exc:
        raise WarehouseDocumentError(f"{label}: {_user_message(exc)}") from None

    line.bundle_revision = recipe.revision
    line.save(update_fields=["movement", "cost_price", "bundle_revision"])
    document.bundle_parts = parts
    document.status = WarehouseDocument.STATUS_COMPLETED
    document.completed_by = user
    document.completed_at = timezone.now()
    document.save()
    AuditService.log(
        action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE,
        actor=user,
        tenant=document.tenant,
        target_model="WarehouseDocument",
        target_id=str(document.pk),
        changes={
            "number": document.display_number,
            "kind": document.kind,
            "bundle": bundle.pk,
            "quantity": str(count),
            "revision": recipe.revision,
            "parts": parts,
        },
        description=f"{document.get_kind_display()} {document.display_number}: {count} × {bundle}",
    )
    return document
