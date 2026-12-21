"""«Tovar qabul qilish» (v2.2.1): the fast receiving sheet's Excel template and file import.

The import only reads. Each row is matched to a product by its barcode (a product's extra
barcodes count too) or SKU, and the lines go back to the sheet, where the person checks them
and saves the intake document as usual. Nothing is written here, so a file with a bad row is
refused whole and the sheet stays as it was.

Columns depend on the person: "Asl narx" needs ``catalog.view_cost_price``, the new prices need
``catalog.change_product`` and "Ulgurji 2" needs ``catalog.view_wholesale2`` as well. A column the
person may not use is left out of their template and ignored in their file.
"""

from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from apps.catalog.models import ProductVariant
from apps.inventory.services.document_service import MAX_LINES

MONEY_LIMIT = Decimal("9999999999.99")
QUANTITY_LIMIT = Decimal("99999999999.999")

COLUMN_TITLES = {
    "barcode": "Shtrix-kod",
    "sku": "SKU",
    "name": "Mahsulot (ixtiyoriy)",
    "quantity": "Soni",
    "cost_price": "Asl narx",
    "price_min": "Ulgurji 2",
    "price_partner": "Ulgurji 1",
    "price_recommended": "Sotuv narxi",
    "batch_code": "Partiya kodi",
    "expires_on": "Yaroqlilik muddati",
    "note": "Izoh",
}

ALIASES = {
    "barcode": {"shtrix-kod", "shtrix kod", "shtrixkod", "barcode"},
    "sku": {"sku"},
    "name": {"mahsulot (ixtiyoriy)", "mahsulot", "mahsulot nomi", "nomi"},
    "quantity": {"soni", "miqdor", "miqdori"},
    "cost_price": {"asl narx", "asl narxi", "kelgan narxi", "kelgan narx"},
    "price_min": {"ulgurji 2"},
    "price_partner": {"ulgurji 1"},
    "price_recommended": {"sotuv narxi", "sotish narxi"},
    "batch_code": {"partiya kodi", "partiya"},
    "expires_on": {"yaroqlilik muddati", "yaroqlilik"},
    "note": {"izoh"},
}

PRICE_FIELDS = ("price_min", "price_partner", "price_recommended")


class IntakeSheetImportError(Exception):
    def __init__(self, message, rows=None):
        super().__init__(message)
        self.rows = rows or []


def allowed_columns(*, cost: bool, prices: bool, wholesale2: bool) -> list[str]:
    """The template's and the import's columns for this person, in sheet order."""
    columns = ["barcode", "sku", "name", "quantity"]
    if cost:
        columns.append("cost_price")
    if prices:
        if wholesale2:
            columns.append("price_min")
        columns += ["price_partner", "price_recommended"]
    columns += ["batch_code", "expires_on", "note"]
    return columns


def template_headers(columns) -> list[str]:
    return [COLUMN_TITLES[column] for column in columns]


def _number(text):
    cleaned = str(text).replace(" ", "").replace("\u00a0", "").replace("\u202f", "").replace(",", ".")
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        return None
    return value if value.is_finite() else None


def _date(text):
    text = str(text).strip()
    for pattern in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y", "%d-%m-%Y"):
        try:
            return datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    return None


def _columns(header, columns):
    names = [str(value).strip().lower() for value in header]
    found = {}
    for field in columns:
        matches = [index for index, name in enumerate(names) if name in ALIASES[field]]
        if len(matches) > 1:
            raise IntakeSheetImportError(f"“{header[matches[1]]}” ustuni takrorlangan.")
        if matches:
            found[field] = matches[0]
    if "quantity" not in found:
        raise IntakeSheetImportError("Faylda “Soni” ustuni yo‘q. Shablonni yuklab olib to‘ldiring.")
    if "barcode" not in found and "sku" not in found:
        raise IntakeSheetImportError("Faylda “Shtrix-kod” yoki “SKU” ustuni bo‘lishi kerak.")
    return found


def _variants_for(tenant, barcodes, skus):
    by_barcode = {
        variant.barcode: variant
        for variant in ProductVariant.objects.filter(tenant=tenant, barcode__in=barcodes).only("pk", "barcode")
    }
    from apps.catalog.services import card_service

    extra = card_service.variant_ids_for(tenant, set(barcodes) - set(by_barcode))
    if extra:
        found = ProductVariant.objects.filter(tenant=tenant, pk__in=extra.values()).only("pk", "barcode").in_bulk()
        by_barcode.update({code: found[variant_id] for code, variant_id in extra.items() if variant_id in found})
    by_sku = {
        variant.sku: variant for variant in ProductVariant.objects.filter(tenant=tenant, sku__in=skus).only("pk", "sku")
    }
    return by_barcode, by_sku


def read_rows(tenant, rows, *, columns):
    """The file's rows as sheet lines: ``[{"variant_id", "quantity", "cost_price", ...}]`` in file
    order. Raises ``IntakeSheetImportError`` with every bad row (row numbers as in Excel)."""
    if not rows:
        raise IntakeSheetImportError("Fayl bo‘sh.")
    found = _columns(rows[0], columns)
    wanted = []
    problems = []
    for number, values in enumerate(rows[1:], start=2):
        if not any(str(value).strip() for value in values):
            continue

        def cell(field, values=values):
            index = found.get(field)
            return str(values[index]).strip() if index is not None and index < len(values) else ""

        barcode, sku = cell("barcode"), cell("sku")
        if not barcode and not sku:
            problems.append({"row": number, "message": "Shtrix-kod yoki SKU yozilmagan."})
            continue
        line = {"row": number, "barcode": barcode, "sku": sku}
        text = cell("quantity")
        quantity = _number(text) if text else None
        if quantity is None or quantity <= 0 or quantity > QUANTITY_LIMIT:
            problems.append({"row": number, "message": "Soni yozilmagan." if not text else f"Soni “{text}” noto‘g‘ri."})
            continue
        line["quantity"] = quantity
        bad = False
        for field in ("cost_price", *PRICE_FIELDS):
            if field not in found:
                continue
            text = cell(field)
            if text == "":
                line[field] = None
                continue
            value = _number(text)
            if value is None or value < 0 or value > MONEY_LIMIT:
                problems.append({"row": number, "message": f"{COLUMN_TITLES[field]} “{text}” noto‘g‘ri."})
                bad = True
                break
            line[field] = value.quantize(Decimal("0.01"))
        if bad:
            continue
        text = cell("expires_on")
        if text:
            expires_on = _date(text)
            if expires_on is None:
                problems.append({"row": number, "message": f"Yaroqlilik muddati “{text}” sana emas (masalan 2027-06-30)."})
                continue
            line["expires_on"] = expires_on
        line["batch_code"] = cell("batch_code")[:80]
        line["note"] = cell("note")[:255]
        wanted.append(line)
    if len(wanted) > MAX_LINES:
        problems.append({"row": None, "message": f"Bitta hujjatda ko‘pi bilan {MAX_LINES} ta qator bo‘ladi."})
    by_barcode, by_sku = _variants_for(
        tenant, {line["barcode"] for line in wanted if line["barcode"]}, {line["sku"] for line in wanted if line["sku"]}
    )
    lines = []
    for line in wanted:
        variant = by_barcode.get(line["barcode"]) or by_sku.get(line["sku"])
        if variant is None:
            label = " / ".join(
                part for part in (line["barcode"] and f"shtrix-kod {line['barcode']}", line["sku"] and f"SKU {line['sku']}") if part
            )
            problems.append({"row": line["row"], "message": f"{label} bo‘yicha tovar topilmadi. Avval tovarni yarating."})
            continue
        line["variant_id"] = variant.pk
        lines.append(line)
    if problems:
        raise IntakeSheetImportError(f"Faylda {len(problems)} ta xato bor. Hech narsa qo‘shilmadi.", problems)
    return lines


def plain(value):
    """A line value for JSON: numbers as strings, dates as ISO text."""
    if isinstance(value, Decimal):
        return format(value.normalize(), "f") if value == value.to_integral() else str(value)
    if isinstance(value, date):
        return value.isoformat()
    return value
