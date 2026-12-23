"""Eski savdolar: receipts brought over from the shop's previous till program.

The import only adds read-only history rows (LegacySale). It never changes stock, cash,
debts, bonuses or ILBI's own sales and reports. Every receipt is checked before anything is
saved; a file with a bad receipt saves nothing. A receipt whose ``source_id`` the shop already
has is skipped, so the same file can be sent again after a timeout.
"""

from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.exceptions import ValidationError

from apps.sales.models import LegacySale
from apps.tenants.models import Tenant

# Receipts accepted by one call; a bigger history is sent in parts.
MAX_IMPORT_RECEIPTS = 1000
MAX_ITEMS_PER_RECEIPT = 500
CURRENCIES = ("UZS", "USD")
MONEY_LIMIT = Decimal("99999999999999.99")
# Till programs did not exist earlier; a year typed wrong would break every list that sorts by day.
EARLIEST_YEAR = 1990


def _text(value, limit):
    # The database keeps no NUL characters; a broken export may carry them.
    return str(value if value is not None else "").replace("\x00", "").strip()[:limit]


def _sold_at(value, number):
    try:
        sold_at = parse_datetime(str(value or ""))
    except ValueError:  # reads like a date, but there is no such day: 2026-13-01
        sold_at = None
    if sold_at is None:
        raise ValidationError({"detail": f"{number}-chek: sana noto‘g‘ri (ISO ko‘rinishida bo‘lsin)."})
    if not EARLIEST_YEAR <= sold_at.year <= timezone.localdate().year + 1:
        raise ValidationError({"detail": f"{number}-chek: {sold_at.year}-yil savdo sanasi bo‘la olmaydi."})
    return timezone.make_aware(sold_at) if timezone.is_naive(sold_at) else sold_at


def _money(value, field, number):
    if value in (None, ""):
        return Decimal("0")
    try:
        amount = Decimal(str(value).replace(" ", "").replace(",", "."))
    except (InvalidOperation, ValueError):
        raise ValidationError({"detail": f"{number}-chek: “{field}” raqam emas."}) from None
    if not amount.is_finite() or abs(amount) > MONEY_LIMIT:
        raise ValidationError({"detail": f"{number}-chek: “{field}” juda katta."})
    return amount.quantize(Decimal("0.01"))


def _number(value, field, number):
    """A quantity or price inside a line, kept as a plain JSON number string."""
    return str(_money(value, field, number).normalize()) if value not in (None, "") else "0"


def _currency(value):
    value = _text(value, 3).upper()
    return value if value in CURRENCIES else "UZS"


def _clean_receipt(raw, number):
    if not isinstance(raw, dict):
        raise ValidationError({"detail": f"{number}-chek noto‘g‘ri ko‘rinishda."})
    source_id = _text(raw.get("source_id"), 64)
    if not source_id:
        raise ValidationError({"detail": f"{number}-chek: source_id yo‘q."})
    sold_at = _sold_at(raw.get("sold_at"), number)
    raw_items = raw.get("items") or []
    raw_payments = raw.get("payments") or []
    if not isinstance(raw_items, list) or not isinstance(raw_payments, list):
        raise ValidationError({"detail": f"{number}-chek: qatorlar yoki to‘lovlar ro‘yxat emas."})
    if len(raw_items) > MAX_ITEMS_PER_RECEIPT:
        raise ValidationError({"detail": f"{number}-chekda {MAX_ITEMS_PER_RECEIPT} tadan ko‘p qator bor."})
    items = []
    for item in raw_items:
        if not isinstance(item, dict):
            raise ValidationError({"detail": f"{number}-chek: qator noto‘g‘ri ko‘rinishda."})
        items.append({
            "name": _text(item.get("name"), 255),
            "barcode": _text(item.get("barcode"), 64),
            "unit": _text(item.get("unit"), 20),
            "quantity": _number(item.get("quantity"), "miqdor", number),
            "price": _number(item.get("price"), "narx", number),
            "discount": _number(item.get("discount"), "chegirma", number),
            "total": _number(item.get("total"), "summa", number),
            "currency": _currency(item.get("currency")),
            "returned_quantity": _number(item.get("returned_quantity"), "qaytarilgan miqdor", number),
        })
    payments = []
    for payment in raw_payments:
        if not isinstance(payment, dict):
            raise ValidationError({"detail": f"{number}-chek: to‘lov noto‘g‘ri ko‘rinishda."})
        payments.append({
            "type": _text(payment.get("type"), 60),
            "amount_in": _number(payment.get("amount_in"), "to‘lov", number),
            "amount_out": _number(payment.get("amount_out"), "qaytim", number),
            "purpose": _text(payment.get("purpose"), 60),
        })
    receipt = {
        "source_id": source_id,
        "number": _text(raw.get("number"), 64),
        "sold_at": sold_at,
        "cashier": _text(raw.get("cashier"), 150),
        "customer": _text(raw.get("customer"), 150),
        "cashbox": _text(raw.get("cashbox"), 100),
        "shift": _text(raw.get("shift"), 64),
        "currency": _currency(raw.get("currency")),
        "total": _money(raw.get("total"), "jami", number),
        "discount": _money(raw.get("discount"), "chegirma", number),
        "returned_amount": _money(raw.get("returned_amount"), "qaytarilgan summa", number),
        "items": items,
        "payments": payments,
        "note": _text(raw.get("note"), 500),
    }
    words = [receipt["number"], receipt["customer"], receipt["cashier"], receipt["cashbox"]]
    words += [line["name"] for line in items] + [line["barcode"] for line in items]
    receipt["search_text"] = " ".join(word for word in words if word).lower()
    return receipt


class LegacySaleImportService:
    @staticmethod
    def import_receipts(*, tenant, user, receipts, request=None):
        """Save the receipts the shop does not have yet; return how many were added and skipped."""
        if not isinstance(receipts, list) or not receipts:
            raise ValidationError({"detail": "Cheklar ro‘yxati bo‘sh."})
        if len(receipts) > MAX_IMPORT_RECEIPTS:
            raise ValidationError(
                {"detail": f"Bir martada ko‘pi bilan {MAX_IMPORT_RECEIPTS} ta chek yuboring; qolganini keyingi qismda."}
            )
        cleaned, seen = [], set()
        for number, raw in enumerate(receipts, start=1):
            receipt = _clean_receipt(raw, number)
            if receipt["source_id"] in seen:
                raise ValidationError(
                    {"detail": f"{number}-chek faylda takrorlangan (source_id {receipt['source_id']})."}
                )
            seen.add(receipt["source_id"])
            cleaned.append(receipt)
        with transaction.atomic():
            Tenant.objects.select_for_update().get(pk=tenant.pk)
            existing = set(
                LegacySale.objects.filter(tenant=tenant, source_id__in=seen).values_list("source_id", flat=True)
            )
            rows = [
                LegacySale(tenant=tenant, imported_by=user, **receipt)
                for receipt in cleaned
                if receipt["source_id"] not in existing
            ]
            LegacySale.objects.bulk_create(rows, batch_size=500)
            result = {
                "added": len(rows),
                "skipped": len(cleaned) - len(rows),
                "total": LegacySale.objects.filter(tenant=tenant).count(),
            }
            if rows:
                from apps.core.services.audit_service import AuditService

                AuditService.log(
                    action="legacy_sale_import",
                    actor=user,
                    tenant=tenant,
                    target_model="LegacySale",
                    target_id="",
                    changes={"added": result["added"], "skipped": result["skipped"]},
                    description="Eski dasturdagi savdo cheklari arxivga yuklandi",
                    request=request,
                )
        return result
