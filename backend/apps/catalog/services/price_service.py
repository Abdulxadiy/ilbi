"""Sale prices (F-13): the history of every change, shop-wide revaluation and the new prices an
intake document carries.

A product has three sale prices (the owner's price system, v2.2.0): the "Sotuv narxi"
(``price_recommended``), the "Ulgurji 1" (``price_partner``) and the cheapest "Ulgurji 2"
(``price_min``, see ``apps.catalog.wholesale``). The fourth, the "asl narx", is what the shop paid. Whatever changes them goes through here, so each change
gets one history row (``PriceChange``) and an audit entry. History rows are written by the live
server only (see ``PriceChange``); a desktop's own catalog edits are recorded when the server
replays them.
"""

import uuid
from decimal import Decimal

from django.conf import settings
from django.db import transaction

from apps.catalog.models import PriceChange, ProductVariant

PRICE_FIELDS = ("price_partner", "price_min", "price_recommended")
HISTORY_FIELDS = {"price_partner": "partner", "price_min": "min", "price_recommended": "recommended"}
PRICE_LABELS = {"price_partner": "ulgurji 1", "price_min": "ulgurji 2", "price_recommended": "sotuv narxi"}
MAX_REVALUE_LINES = 500
_UNSET = object()


class PriceServiceError(Exception):
    """The prices cannot be saved as sent. The message is for the user."""


class PriceConflict(PriceServiceError):
    """Someone changed some of the prices after the table was opened. ``current`` holds those
    products' prices now, so the page can show them without reloading every page."""

    def __init__(self, message, variant_ids, current=None):
        super().__init__(message)
        self.variant_ids = variant_ids
        self.current = current or {}


def prices_of(variant):
    return {field: getattr(variant, field) for field in PRICE_FIELDS}


def recording_enabled():
    return not getattr(settings, "DESKTOP_MODE", False)


def money_text(value):
    """12500.00 -> "12 500", 12.5 -> "12,50": how the pages write a price."""
    value = Decimal(value)
    if value == value.to_integral_value():
        return f"{int(value):,}".replace(",", " ")
    whole, cents = f"{value:.2f}".split(".")
    return f"{int(whole):,}".replace(",", " ") + "," + cents


def last_costs(tenant_id, variant_ids):
    """What the shop last paid for one unit of each product (None when it never bought it)."""
    from apps.inventory.models import Stock

    return dict(
        Stock.objects.filter(tenant_id=tenant_id, product_variant_id__in=list(variant_ids)).values_list(
            "product_variant_id", "last_cost_price"
        )
    )


def _actor(user):
    return user if user is not None and getattr(user, "is_authenticated", False) and user.pk else None


def _history_row(variant, before, *, actor, source, batch, reference, note, cost_price):
    old = before or {}
    return PriceChange(
        tenant_id=variant.tenant_id,
        product_variant=variant,
        changed_by=_actor(actor),
        source=source,
        batch=batch,
        reference=(reference or "")[:40],
        note=(note or "").strip()[:255],
        old_partner=old.get("price_partner"),
        old_min=old.get("price_min"),
        old_recommended=old.get("price_recommended"),
        new_partner=variant.price_partner,
        new_min=variant.price_min,
        new_recommended=variant.price_recommended,
        cost_price=cost_price,
    )


def _changes(before, variant):
    return {
        field: {"old": str(before[field]), "new": str(getattr(variant, field))}
        for field in PRICE_FIELDS
        if before[field] != getattr(variant, field)
    }


class PriceService:
    @staticmethod
    def record(variant, before, *, actor=None, source, batch=None, reference="", note="", cost_price=_UNSET):
        """One history row for a variant whose prices differ from ``before`` (None: a new product).
        Nothing is written when no price changed, or on a desktop."""
        if before is not None and before == prices_of(variant):
            return None
        if not recording_enabled():
            return None
        if cost_price is _UNSET:
            cost_price = last_costs(variant.tenant_id, [variant.pk]).get(variant.pk)
        row = _history_row(
            variant, before, actor=actor, source=source, batch=batch, reference=reference, note=note,
            cost_price=cost_price,
        )
        row.save()
        return row

    @staticmethod
    def audit(variant, before, *, actor, request=None, description=""):
        """The audit entry of one variant's price change, as single edits always wrote it."""
        changes = _changes(before, variant)
        if not changes:
            return None
        from apps.core.models import AuditAction
        from apps.core.services.audit_service import AuditService

        return AuditService.log(
            action=AuditAction.PRICE_CHANGE,
            actor=actor,
            tenant=variant.tenant,
            target_model="ProductVariant",
            target_id=str(variant.pk),
            changes=changes,
            description=description or f"Prices changed for variant '{variant.name}'",
            request=request,
        )

    @classmethod
    def record_edit(cls, variant, before, *, actor, request=None, description=""):
        """A price changed by editing the product: history and audit."""
        cls.record(variant, before, actor=actor, source=PriceChange.SOURCE_EDIT)
        cls.audit(variant, before, actor=actor, request=request, description=description)

    @staticmethod
    def _bulk_audit(tenant, actor, request, *, description, batch, rows, extra=None):
        from apps.core.models import AuditAction
        from apps.core.services.audit_service import AuditService

        AuditService.log(
            action=AuditAction.PRICE_CHANGE,
            actor=actor,
            tenant=tenant,
            target_model="PriceChange",
            target_id=str(batch),
            changes={**(extra or {}), "count": len(rows), "variants": rows},
            description=description,
            request=request,
        )

    @classmethod
    @transaction.atomic
    def revalue(cls, *, tenant, actor, lines, note="", request=None):
        """Set new prices for up to 500 products at once ("qayta baholash").

        Each line is ``{"variant_id", "price_partner"?, "price_min"?, "price_recommended"?, "seen"?}``;
        a price left out stays as it is. ``seen`` holds the prices the person saw when the table was
        opened: when one of the prices being changed differs from it, someone else changed it
        meanwhile and nothing is saved (PriceConflict names those products).
        """
        lines = list(lines)
        if not lines:
            raise PriceServiceError("Hech bo‘lmasa bitta tovar narxini kiriting.")
        if len(lines) > MAX_REVALUE_LINES:
            raise PriceServiceError(f"Bir martada ko‘pi bilan {MAX_REVALUE_LINES} ta tovar narxini o‘zgartirish mumkin.")
        ids = [line["variant_id"] for line in lines]
        if len(set(ids)) != len(ids):
            raise PriceServiceError("Bitta tovar ro‘yxatda ikki marta kelgan.")
        variants = {
            variant.pk: variant
            for variant in ProductVariant.objects.select_for_update(of=("self",))
            .filter(tenant=tenant, pk__in=ids)
            .select_related("product")
            .order_by("pk")
        }
        if len(variants) != len(ids):
            raise PriceServiceError("Ba’zi tovarlar topilmadi yoki boshqa do‘konga tegishli.")
        problems, conflicts, conflict_ids = [], [], []
        for position, line in enumerate(lines, start=1):
            variant = variants[line["variant_id"]]
            label = f"{position}-qator ({variant.product.name} — {variant.name})"
            fields = [field for field in PRICE_FIELDS if line.get(field) is not None]
            if not variant.is_active or not variant.product.is_active:
                problems.append(f"{label}: tovar arxivda.")
            elif not fields:
                problems.append(f"{label}: yangi narx kiritilmagan.")
            seen = line.get("seen") or {}
            changed_meanwhile = [
                field for field in fields if seen.get(field) is not None and seen[field] != getattr(variant, field)
            ]
            if changed_meanwhile:
                conflict_ids.append(variant.pk)
                field = changed_meanwhile[0]
                conflicts.append(
                    f"{label}: {PRICE_LABELS[field]} {money_text(seen[field])} edi, hozir {money_text(getattr(variant, field))}"
                )
        if problems:
            more = f" Yana {len(problems) - 5} ta qatorda ham xato bor." if len(problems) > 5 else ""
            raise PriceServiceError(" ".join(problems[:5]) + more)
        if conflicts:
            more = f"; yana {len(conflicts) - 3} ta tovar" if len(conflicts) > 3 else ""
            raise PriceConflict(
                "Jadval ochilgandan keyin ba’zi narxlar boshqa joyda o‘zgargan: " + "; ".join(conflicts[:3]) + more
                + ". Jadvalni yangilang va qayta kiriting.",
                conflict_ids,
                {
                    str(pk): {field: str(getattr(variants[pk], field)) for field in PRICE_FIELDS}
                    for pk in conflict_ids
                },
            )

        batch = uuid.uuid4()
        costs = last_costs(tenant.pk, ids)
        history, audited = [], {}
        for line in lines:
            variant = variants[line["variant_id"]]
            before = prices_of(variant)
            for field in PRICE_FIELDS:
                if line.get(field) is not None:
                    setattr(variant, field, line[field])
            if prices_of(variant) == before:
                continue
            variant.save(update_fields=[field for field in PRICE_FIELDS if getattr(variant, field) != before[field]])
            audited[str(variant.pk)] = _changes(before, variant)
            if recording_enabled():
                history.append(
                    _history_row(
                        variant, before, actor=actor, source=PriceChange.SOURCE_REVALUATION, batch=batch,
                        reference="", note=note, cost_price=costs.get(variant.pk),
                    )
                )
        PriceChange.objects.bulk_create(history)
        if audited:
            cls._bulk_audit(
                tenant, actor, request, batch=batch, rows=audited, extra={"note": (note or "").strip()[:255]},
                description=f"Qayta baholash: {len(audited)} ta tovar narxi o‘zgardi",
            )
        return {
            "batch": str(batch) if audited else None,
            "changed": len(audited),
            "unchanged": len(lines) - len(audited),
            "changed_ids": [int(pk) for pk in audited],
        }

    @classmethod
    def apply_intake(cls, document, lines, *, actor):
        """Completing an intake sets the new prices its lines carry, with the document's number in
        the history. Runs inside the completion's transaction."""
        priced = [line for line in lines if any(getattr(line, field) is not None for field in LINE_PRICE_FIELDS)]
        if not priced:
            return 0
        wanted = {}
        for line in sorted(priced, key=lambda row: row.position):
            wanted.setdefault(line.product_variant_id, line)
        variants = {
            variant.pk: variant
            for variant in ProductVariant.objects.select_for_update(of=("self",))
            .filter(tenant_id=document.tenant_id, pk__in=list(wanted))
            .order_by("pk")
        }
        batch = uuid.uuid4()
        history, audited = [], {}
        for variant_id, line in wanted.items():
            variant = variants[variant_id]
            before = prices_of(variant)
            for line_field, field in LINE_PRICE_FIELDS.items():
                value = getattr(line, line_field)
                if value is not None:
                    setattr(variant, field, value)
            if prices_of(variant) == before:
                continue
            variant.save(update_fields=[field for field in PRICE_FIELDS if getattr(variant, field) != before[field]])
            audited[str(variant.pk)] = _changes(before, variant)
            if recording_enabled():
                history.append(
                    _history_row(
                        variant, before, actor=actor, source=PriceChange.SOURCE_INTAKE, batch=batch,
                        reference=document.display_number, note="", cost_price=line.cost_price,
                    )
                )
        PriceChange.objects.bulk_create(history)
        if audited:
            cls._bulk_audit(
                document.tenant, actor, None, batch=batch, rows=audited,
                extra={"document": document.display_number},
                description=f"Kirim {document.display_number}: {len(audited)} ta tovar narxi o‘zgardi",
            )
        return len(audited)


# Intake lines carry the new prices under these names.
LINE_PRICE_FIELDS = {
    "new_price_partner": "price_partner",
    "new_price_min": "price_min",
    "new_price_recommended": "price_recommended",
}
