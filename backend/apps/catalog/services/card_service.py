"""Product card (F-28, F-14) and label scales (F-07).

The card rows (``VariantCard``, ``VariantBarcode``) are cloud records written through the live-only
``catalog/cards/`` endpoints. The till must still find a product by its second barcode, or by the
barcode a scale printed, while the desktop is offline, so ``policy()`` hands the desktop two maps
with each snapshot and the lookups below read them there instead of the tables.

A scale barcode is an EAN-13: two prefix digits the shop chose on its scale (20–29 usually), then
the PLU in ``code_length`` digits, then the weight in grams in the remaining digits, then the
check digit. Nothing is read as a scale barcode until the shop names its prefixes.
"""

from __future__ import annotations

import re
import secrets
from decimal import Decimal

from django.conf import settings
from django.db import IntegrityError, transaction

from apps.catalog.models import ProductVariant, VariantBarcode, VariantCard
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService

MAX_BARCODES = 20
# Bounds what one snapshot carries; a shop past it still finds every barcode while online.
POLICY_LIMIT = 50_000
BARCODE_RE = re.compile(r"^[0-9A-Za-z\-._/+]{1,64}$")
GRAM = Decimal("0.001")
WEIGHT_UNITS = {"kg"}


class CardError(Exception):
    pass


def _desktop() -> bool:
    return bool(getattr(settings, "DESKTOP_MODE", False))


def _stored(key):
    from apps.desktop_sync.local import get_state

    value = (get_state("pos_policy") or {}).get(key)
    return value if isinstance(value, dict) else {}


# --- barcodes ---------------------------------------------------------------------------------


def clean_barcodes(values) -> list[str]:
    """The extra barcodes as given, trimmed, without repeats, each one checked."""
    if values is None:
        return []
    if not isinstance(values, (list, tuple)):
        raise CardError("Shtrix-kodlar ro‘yxat bo‘lishi kerak.")
    seen, result = set(), []
    for raw in values:
        code = str(raw or "").strip()
        if not code:
            continue
        if not BARCODE_RE.match(code):
            raise CardError(f"«{code[:64]}» shtrix-kod bo‘la olmaydi: faqat harf, raqam va - . _ / + belgilari.")
        if code not in seen:
            seen.add(code)
            result.append(code)
    if len(result) > MAX_BARCODES:
        raise CardError(f"Bitta tovarga {MAX_BARCODES} tagacha qo‘shimcha shtrix-kod qo‘shiladi.")
    return result


def barcode_owner(tenant, code, *, exclude_variant_id=None):
    """The variant that already answers to ``code`` in this shop, by its own or an extra barcode."""
    main = ProductVariant.objects.filter(tenant=tenant, barcode=code)
    extra = VariantBarcode.objects.filter(tenant=tenant, barcode=code)
    if exclude_variant_id:
        main = main.exclude(pk=exclude_variant_id)
        extra = extra.exclude(product_variant_id=exclude_variant_id)
    row = main.select_related("product").first()
    if row:
        return row
    found = extra.select_related("product_variant__product").first()
    return found.product_variant if found else None


def free_shop_barcode(tenant, *, exclude_variant_id=None) -> str:
    """A new in-store EAN-13 (prefix 20, kept for a shop's own codes) no goods card of this
    shop answers to yet. It is not reserved: the unique barcode index still guards the save."""
    while True:
        base = f"20{secrets.randbelow(10**10):010d}"
        barcode = f"{base}{ean13_check(base)}"
        taken = barcode_owner(tenant, barcode, exclude_variant_id=exclude_variant_id) is not None
        if not taken and not VariantBarcode.objects.filter(tenant=tenant, barcode=barcode).exists():
            return barcode


def variant_ids_for(tenant, codes) -> dict[str, int]:
    """``{barcode: variant id}`` for the given codes found among the extra barcodes."""
    codes = [str(code).strip() for code in codes if str(code or "").strip()]
    if not codes:
        return {}
    if _desktop():
        stored = _stored("barcodes")
        return {code: int(stored[code]) for code in codes if str(stored.get(code, "")).isdigit()}
    return dict(
        VariantBarcode.objects.filter(tenant=tenant, barcode__in=codes).values_list("barcode", "product_variant_id")
    )


def variant_ids_matching(tenant, text) -> set[int]:
    """Variants with an extra barcode containing ``text`` (the catalog search box)."""
    text = (text or "").strip()
    if not text:
        return set()
    if _desktop():
        lowered = text.lower()
        return {int(v) for code, v in _stored("barcodes").items() if lowered in code.lower() and str(v).isdigit()}
    return set(
        VariantBarcode.objects.filter(tenant=tenant, barcode__icontains=text).values_list("product_variant_id", flat=True)
    )


# --- scales -----------------------------------------------------------------------------------


def ean13_check(digits12: str) -> int:
    total = sum(int(d) * (3 if index % 2 else 1) for index, d in enumerate(digits12))
    return (10 - total % 10) % 10


def scale_settings(tenant) -> tuple[list[str], int]:
    if _desktop():
        stored = _stored("scale")
        prefixes = [p for p in stored.get("prefixes") or [] if isinstance(p, str)]
        length = stored.get("code_length")
        return prefixes, length if length in (4, 5, 6) else 5
    from apps.sales.services.pos_settings_service import pos_settings

    row = pos_settings(tenant)
    return parse_prefixes(row.scale_prefixes), row.scale_code_length


def parse_prefixes(text) -> list[str]:
    """``"20, 21,22"`` → ``["20", "21", "22"]``; each a two-digit number."""
    result = []
    for part in re.split(r"[,\s;]+", str(text or "").strip()):
        if not part:
            continue
        if not re.fullmatch(r"\d{2}", part):
            raise CardError("Tarozi prefiksi ikki raqamdan iborat bo‘ladi, masalan 20 yoki 21,22.")
        if part not in result:
            result.append(part)
    if len(result) > 10:
        raise CardError("Ko‘pi bilan 10 ta prefiks.")
    return result


def read_scale(tenant, value):
    """``(plu, kilograms)`` when ``value`` is a scale barcode of this shop, otherwise ``None``."""
    value = (value or "").strip()
    if not re.fullmatch(r"\d{13}", value):
        return None
    prefixes, length = scale_settings(tenant)
    if not prefixes or value[:2] not in prefixes:
        return None
    if ean13_check(value[:12]) != int(value[12]):
        return None
    plu = int(value[2:2 + length])
    grams = int(value[2 + length:12])
    if plu <= 0 or grams <= 0:
        return None
    return plu, (Decimal(grams) * GRAM).quantize(GRAM)


def variant_for_plu(tenant, plu) -> int | None:
    if _desktop():
        found = (_stored("scale").get("plu") or {}).get(str(plu))
        return int(found) if str(found or "").isdigit() else None
    return (
        VariantCard.objects.filter(tenant=tenant, plu=plu, is_weighted=True)
        .values_list("product_variant_id", flat=True)
        .first()
    )


def policy(tenant) -> dict:
    """What the desktop till needs offline from the cards: barcodes and scale PLUs."""
    barcodes = dict(
        VariantBarcode.objects.filter(tenant=tenant, product_variant__is_active=True)
        .order_by("id")
        .values_list("barcode", "product_variant_id")[:POLICY_LIMIT]
    )
    from apps.sales.services.pos_settings_service import pos_settings

    row = pos_settings(tenant)
    plu = {
        str(number): variant_id
        for number, variant_id in VariantCard.objects.filter(
            tenant=tenant, is_weighted=True, plu__isnull=False, product_variant__is_active=True
        ).values_list("plu", "product_variant_id")[:POLICY_LIMIT]
    }
    try:
        prefixes = parse_prefixes(row.scale_prefixes)
    except CardError:
        prefixes = []
    return {
        "barcodes": {code: variant_id for code, variant_id in barcodes.items()},
        "scale": {"prefixes": prefixes, "code_length": row.scale_code_length, "plu": plu},
    }


def update_scale_settings(tenant, *, actor, prefixes=None, code_length=None):
    from apps.sales.models import PosSettings

    with transaction.atomic():
        row, _ = PosSettings.objects.select_for_update().get_or_create(tenant=tenant)
        changes = {}
        if prefixes is not None:
            text = ",".join(parse_prefixes(prefixes))
            if text != row.scale_prefixes:
                changes["scale_prefixes"] = {"old": row.scale_prefixes, "new": text}
                row.scale_prefixes = text
        if code_length is not None:
            if code_length not in (4, 5, 6):
                raise CardError("PLU uzunligi 4, 5 yoki 6 raqam bo‘ladi.")
            if code_length != row.scale_code_length:
                changes["scale_code_length"] = {"old": row.scale_code_length, "new": code_length}
                row.scale_code_length = code_length
        if changes:
            row.updated_by = actor
            row.save()
            AuditService.log(
                action=AuditAction.TENANT_UPDATE,
                actor=actor,
                tenant=tenant,
                target_model="PosSettings",
                target_id=str(tenant.pk),
                changes=changes,
                description="Tarozi sozlamalari o‘zgartirildi",
            )
        return row


# --- the card -----------------------------------------------------------------------------------


def card_of(variant) -> dict:
    card = getattr(variant, "_card_cache", None)
    if card is None:
        try:
            card = variant.card
        except VariantCard.DoesNotExist:
            card = None
    extras = [row.barcode for row in variant.extra_barcodes.all()]
    return {
        "article": card.article if card else "",
        "season": card.season if card else "",
        "is_marked": bool(card and card.is_marked),
        "is_weighted": bool(card and card.is_weighted),
        "plu": card.plu if card else None,
        "pack_name": card.pack_name if card else "",
        "pack_size": card.pack_size if card else None,
        "price_transfer": card.price_transfer if card else None,
        "extra_barcodes": extras,
    }


FIELDS = ("article", "season", "is_marked", "is_weighted", "plu", "pack_name", "pack_size", "price_transfer")


def save_card(variant, data: dict, *, actor, request=None) -> dict:
    """Write the fields given (a partial update); ``extra_barcodes`` replaces the whole list."""
    tenant = variant.tenant
    before = card_of(variant)
    after = dict(before)
    for field in FIELDS:
        if field in data:
            after[field] = data[field]
    after["article"] = (after["article"] or "").strip()
    after["pack_name"] = (after["pack_name"] or "").strip()
    if after["season"] not in ("", *dict(VariantCard.SEASON_CHOICES)):
        raise CardError("Mavsum noto‘g‘ri.")
    if after["is_weighted"]:
        if variant.unit not in WEIGHT_UNITS:
            raise CardError("Tarozida tortiladigan tovarning o‘lchov birligi kilogramm bo‘lishi kerak.")
        if not after["plu"]:
            raise CardError("Tarozi uchun PLU raqamini kiriting.")
    else:
        after["plu"] = None
    if after["plu"] is not None:
        if not 1 <= int(after["plu"]) <= 999999:
            raise CardError("PLU 1 dan 999999 gacha bo‘ladi.")
        taken = (
            VariantCard.objects.filter(tenant=tenant, plu=after["plu"])
            .exclude(product_variant=variant)
            .select_related("product_variant__product")
            .first()
        )
        if taken:
            raise CardError(f"PLU {after['plu']} allaqachon «{taken.product_variant}» tovariga berilgan.")
    if bool(after["pack_name"]) != bool(after["pack_size"]):
        raise CardError("Qadoq uchun nomi va ichidagi sonini birga kiriting (masalan: quti, 12).")
    if after["pack_size"] is not None and after["pack_size"] <= 0:
        raise CardError("Qadoqdagi son noldan katta bo‘lsin.")
    if after["pack_size"] is not None and variant.unit == "dona" and after["pack_size"] != after["pack_size"].to_integral_value():
        raise CardError("Dona tovarning qadog‘ida butun son bo‘ladi.")

    if "extra_barcodes" in data:
        codes = clean_barcodes(data["extra_barcodes"])
        for code in codes:
            if code == variant.barcode:
                raise CardError(f"«{code}» bu tovarning asosiy shtrix-kodi; qo‘shimchaga yozilmaydi.")
            owner = barcode_owner(tenant, code, exclude_variant_id=variant.pk)
            if owner is not None:
                raise CardError(f"«{code}» shtrix-kodi allaqachon «{owner}» tovarida bor.")
        after["extra_barcodes"] = codes

    changes = {key: {"old": _plain(before[key]), "new": _plain(after[key])} for key in after if before[key] != after[key]}
    if not changes:
        return before
    try:
        with transaction.atomic():
            card, _ = VariantCard.objects.select_for_update().get_or_create(
                product_variant=variant, defaults={"tenant": tenant}
            )
            for field in FIELDS:
                setattr(card, field, after[field])
            card.updated_by = actor
            card.save()
            if "extra_barcodes" in changes:
                VariantBarcode.objects.filter(product_variant=variant).delete()
                VariantBarcode.objects.bulk_create(
                    [VariantBarcode(tenant=tenant, product_variant=variant, barcode=code) for code in after["extra_barcodes"]]
                )
    except IntegrityError as exc:
        raise CardError("Shtrix-kod yoki PLU shu paytda boshqa tovarga berildi. Qayta urinib ko‘ring.") from exc
    AuditService.log(
        action=AuditAction.CATALOG_UPDATE,
        actor=actor,
        tenant=tenant,
        target_model="ProductVariant",
        target_id=str(variant.pk),
        changes=changes,
        description=f"Tovar kartasi: {variant}",
        request=request,
    )
    if hasattr(variant, "_prefetched_objects_cache"):
        variant._prefetched_objects_cache.pop("extra_barcodes", None)
    try:
        del variant.card
    except AttributeError:
        pass
    variant = ProductVariant.objects.get(pk=variant.pk)
    return card_of(variant)


def _plain(value):
    if isinstance(value, Decimal):
        return f"{value.normalize():f}"
    return value


def guard_main_barcode(sender, instance, **kwargs):
    """A variant's own barcode may not be one another variant answers to as an extra barcode.

    Raised as IntegrityError, so every catalog write path that already turns a duplicate barcode
    into a 400 (``catalog_integrity_response``, the import) does the same here. The desktop has no
    extra-barcode rows, and the cloud checks again when the operation is replayed.
    """
    if _desktop() or not instance.barcode or not instance.tenant_id:
        return
    # Its own extra barcode counts too: the same code twice on one card helps nobody.
    if VariantBarcode.objects.filter(tenant_id=instance.tenant_id, barcode=instance.barcode).exists():
        raise IntegrityError("barcode is already an extra barcode of another variant")
