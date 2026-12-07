"""Stocktake ("inventarizatsiya") documents.

A stocktake is a draft that people count into, possibly several at once from the
web, the desktop app or a phone. Each line holds one product: the counted quantity
and the system's quantity at the moment it was counted. Nothing changes stock until
the document is completed; then every line whose count differs writes one ordinary
stock correction (``StockService.adjust``) in a single transaction. Because the
difference is taken against the quantity seen at counting time, sales made after a
line was counted are kept.
"""

from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import F, Max, Q
from django.utils import timezone

from apps.catalog.models import ProductVariant
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import Stock, StockBatch, WarehouseDocument, WarehouseDocumentLine

from .document_service import WarehouseDocumentError, WarehouseDocumentService, line_cost
from .stock_service import StockService, StockServiceError, whole_pieces_error

MAX_STOCKTAKE_LINES = 5000
# More stock corrections than this are written by a background worker: one request
# must finish well within the web server's 30-second limit.
SYNC_COMPLETE_LIMIT = 300
MAX_COUNT = Decimal("99999999.999")
ZEROED_NOTE = "Sanalmagan, 0 deb yozildi"
IMPORT_HEADERS = {
    "barcode": {"shtrix-kod", "shtrix kod", "shtrixkod", "shtrix_kod", "barcode", "штрих-код", "штрихкод"},
    "sku": {"sku", "artikul", "артикул"},
    "quantity": {"sanalgan", "sanaldi", "soni", "miqdor", "quantity", "counted", "количество", "факт"},
}


class StocktakeImportError(WarehouseDocumentError):
    """A file that cannot be applied; ``rows`` lists each bad row for the user."""

    def __init__(self, message, rows=()):
        super().__init__(message)
        self.rows = list(rows)


def scope_variants(document):
    """The products a stocktake covers: all, one category with its subcategories, or
    the goods still held from one supplier's batches."""
    variants = ProductVariant.objects.filter(tenant_id=document.tenant_id)
    if document.scope_category_id:
        variants = variants.filter(
            Q(product__category_id=document.scope_category_id)
            | Q(product__category__parent_id=document.scope_category_id)
        )
    if document.scope_supplier_id:
        held = StockBatch.objects.filter(
            tenant_id=document.tenant_id, quantity__gt=0, supplier__iexact=document.scope_supplier.name
        ).values("product_variant_id")
        variants = variants.filter(pk__in=held)
    return variants


def uncounted_stock(document):
    """Stock rows of the covered products that the system holds and nobody has counted yet."""
    return (
        Stock.objects.filter(
            tenant_id=document.tenant_id,
            quantity__gt=0,
            product_variant_id__in=scope_variants(document).values("pk"),
        )
        .exclude(product_variant_id__in=document.lines.values("product_variant_id"))
        .select_related("product_variant__product__category")
        .order_by("product_variant__product__name", "product_variant__name", "pk")
    )


def _add(totals, currency, amount):
    totals[currency] = totals.get(currency, Decimal("0")) + amount


def stocktake_summary(document):
    """Counts and values of a stocktake, per currency.

    Shortages and surpluses are valued at cost (the batches taken, once completed;
    the last purchase price while a draft) and at today's sale price. A draft also
    reports lines whose stock moved after they were counted and the covered goods
    that nobody has counted.
    """
    draft = document.status == WarehouseDocument.STATUS_DRAFT
    rows = document.lines.values_list(
        "product_variant_id",
        "quantity",
        "expected_quantity",
        "cost_price",
        "product_variant__price_recommended",
        "product_variant__product__category__currency",
    )
    rows = list(rows)
    current, costs = {}, {}
    if draft and rows:
        stock = Stock.objects.filter(
            tenant_id=document.tenant_id, product_variant_id__in=[row[0] for row in rows]
        ).values_list("product_variant_id", "quantity", "last_cost_price")
        for variant_id, quantity, cost in stock:
            current[variant_id] = quantity
            costs[variant_id] = cost
    summary = {
        "counted_lines": len(rows),
        "shortage_lines": 0,
        "surplus_lines": 0,
        "equal_lines": 0,
        "changed_lines": 0,
        "uncounted_lines": uncounted_stock(document).count() if draft else 0,
        "lines_without_cost": 0,
    }
    sale = {"shortage": {}, "surplus": {}}
    cost = {"shortage": {}, "surplus": {}}
    for variant_id, counted, expected, unit_cost, price, currency in rows:
        if draft and current.get(variant_id, Decimal("0")) != expected:
            summary["changed_lines"] += 1
        difference = counted - expected
        if difference == 0:
            summary["equal_lines"] += 1
            continue
        side = "surplus" if difference > 0 else "shortage"
        summary[f"{side}_lines"] += 1
        _add(sale[side], currency, line_cost(abs(difference), price))
        if unit_cost is None and draft:
            unit_cost = costs.get(variant_id)
        if unit_cost is None:
            summary["lines_without_cost"] += 1
        else:
            _add(cost[side], currency, line_cost(abs(difference), unit_cost))
    return summary, sale, cost


def stock_quantities(tenant, variant_ids):
    return dict(
        Stock.objects.filter(tenant=tenant, product_variant_id__in=variant_ids).values_list(
            "product_variant_id", "quantity"
        )
    )


def _plain(value):
    text = format(value.normalize(), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


class StocktakeService:
    @staticmethod
    def _locked_draft(document, *, allow_completing=False):
        locked = WarehouseDocumentService._locked(document, allow_completing=allow_completing)
        if locked.kind != WarehouseDocument.KIND_STOCKTAKE:
            raise WarehouseDocumentError("Bu hujjat inventarizatsiya emas.")
        return locked

    @staticmethod
    def _check_count(variant, quantity):
        if quantity < 0:
            raise WarehouseDocumentError(f"{variant}: sanalgan miqdor manfiy bo‘lmaydi.")
        if quantity > MAX_COUNT:
            raise WarehouseDocumentError(f"{variant}: sanalgan miqdor juda katta.")
        if quantity != quantity.quantize(Decimal("0.001")):
            raise WarehouseDocumentError(f"{variant}: miqdorda ko‘pi bilan 3 ta kasr xonasi bo‘lsin.")
        if whole_pieces_error(variant, quantity):
            raise WarehouseDocumentError(f"{variant}: “dona” tovar soni butun bo‘lishi kerak.")

    @staticmethod
    def _next_position(document):
        return (document.lines.aggregate(n=Max("position"))["n"] or 0) + 1

    @classmethod
    @transaction.atomic
    def count(cls, document, *, user, variant, quantity, mode="set", note=None):
        """Record a count for one product. ``add`` adds to what was counted (a scan),
        ``set`` replaces it. The system's quantity is read again at this moment."""
        if mode not in ("add", "set"):
            raise WarehouseDocumentError("Sanash usuli add yoki set bo‘lsin.")
        document = cls._locked_draft(document)
        if variant.tenant_id != document.tenant_id:
            raise WarehouseDocumentError("Tovar shu do‘konga tegishli emas.")
        if mode == "add" and quantity <= 0:
            raise WarehouseDocumentError(f"{variant}: qo‘shiladigan miqdor noldan katta bo‘lsin.")
        line = document.lines.filter(product_variant=variant).first()
        counted = quantity + (line.quantity if line is not None and mode == "add" else Decimal("0"))
        cls._check_count(variant, counted)
        expected = stock_quantities(document.tenant, [variant.pk]).get(variant.pk, Decimal("0"))
        now = timezone.now()
        if line is None:
            if document.lines.count() >= MAX_STOCKTAKE_LINES:
                raise WarehouseDocumentError(
                    f"Bitta inventarizatsiyada ko‘pi bilan {MAX_STOCKTAKE_LINES} ta tovar bo‘ladi. "
                    "Omborni kategoriyalar bo‘yicha qismlarga bo‘ling."
                )
            line = WarehouseDocumentLine.objects.create(
                document=document,
                position=cls._next_position(document),
                product_variant=variant,
                quantity=counted,
                expected_quantity=expected,
                counted_by=user,
                counted_at=now,
                note=(note or "").strip()[:255],
            )
        else:
            line.quantity = counted
            line.expected_quantity = expected
            line.counted_by = user
            line.counted_at = now
            update = ["quantity", "expected_quantity", "counted_by", "counted_at"]
            if note is not None:
                line.note = note.strip()[:255]
                update.append("note")
            line.save(update_fields=update)
        WarehouseDocument.objects.filter(pk=document.pk).update(updated_at=now)
        return line

    @classmethod
    @transaction.atomic
    def remove(cls, document, *, line_id, user, any_line):
        """Take a product off the count (it was scanned by mistake). Without ``any_line``
        a counter may remove only the lines they counted last."""
        document = cls._locked_draft(document)
        line = document.lines.filter(pk=line_id).first()
        if line is None:
            raise WarehouseDocumentLine.DoesNotExist
        if not any_line and line.counted_by_id != user.pk:
            raise WarehouseDocumentError(
                "Boshqa xodim sanagan qatorni faqat qoldiqni tuzatish huquqi bor xodim o‘chiradi."
            )
        line.delete()
        WarehouseDocument.objects.filter(pk=document.pk).update(updated_at=timezone.now())

    @classmethod
    @transaction.atomic
    def zero_uncounted(cls, document, *, user):
        """Write zero for every covered product the system holds but nobody counted,
        as the shop does once all shelves are done. Returns how many were added."""
        document = cls._locked_draft(document)
        rows = list(uncounted_stock(document).values_list("product_variant_id", "quantity"))
        if not rows:
            return 0
        if document.lines.count() + len(rows) > MAX_STOCKTAKE_LINES:
            raise WarehouseDocumentError(
                f"Bitta inventarizatsiyada ko‘pi bilan {MAX_STOCKTAKE_LINES} ta tovar bo‘ladi. "
                "Omborni kategoriyalar bo‘yicha qismlarga bo‘ling."
            )
        position = cls._next_position(document)
        now = timezone.now()
        WarehouseDocumentLine.objects.bulk_create(
            [
                WarehouseDocumentLine(
                    document=document,
                    position=position + offset,
                    product_variant_id=variant_id,
                    quantity=Decimal("0"),
                    expected_quantity=expected,
                    counted_by=user,
                    counted_at=now,
                    note=ZEROED_NOTE,
                )
                for offset, (variant_id, expected) in enumerate(rows)
            ]
        )
        WarehouseDocument.objects.filter(pk=document.pk).update(updated_at=now)
        return len(rows)

    # -- Excel import --------------------------------------------------------

    @staticmethod
    def _columns(header):
        names = [str(value).strip().lower() for value in header]
        found = {}
        for field, aliases in IMPORT_HEADERS.items():
            matches = [index for index, name in enumerate(names) if name in aliases]
            if len(matches) > 1:
                raise StocktakeImportError(f"“{header[matches[1]]}” ustuni takrorlangan.")
            if matches:
                found[field] = matches[0]
        if "quantity" not in found:
            raise StocktakeImportError("Faylda “Sanalgan” ustuni yo‘q. Shablonni yuklab olib to‘ldiring.")
        if "barcode" not in found and "sku" not in found:
            raise StocktakeImportError("Faylda “Shtrix-kod” yoki “SKU” ustuni bo‘lishi kerak.")
        return found

    @classmethod
    def read_counts(cls, tenant, rows):
        """{variant: summed count} from an import file's rows; a product listed twice
        (counted in two places) is added up. Raises with every bad row."""
        columns = cls._columns(rows[0])
        wanted = []
        problems = []
        for number, values in enumerate(rows[1:], start=2):
            if not any(str(value).strip() for value in values):
                continue

            def cell(field, values=values):
                index = columns.get(field)
                return str(values[index]).strip() if index is not None and index < len(values) else ""

            barcode, sku, text = cell("barcode"), cell("sku"), cell("quantity")
            if not barcode and not sku:
                problems.append({"row": number, "message": "Shtrix-kod yoki SKU yozilmagan."})
                continue
            if text == "":
                # A blank count is "not counted", never zero; the row is skipped.
                continue
            try:
                quantity = Decimal(text.replace(" ", "").replace(" ", "").replace(",", "."))
            except InvalidOperation:
                problems.append({"row": number, "message": f"“{text}” son emas."})
                continue
            if not quantity.is_finite():
                problems.append({"row": number, "message": f"“{text}” son emas."})
                continue
            wanted.append((number, barcode, sku, quantity))
        barcodes = {barcode for _, barcode, _, _ in wanted if barcode}
        skus = {sku for _, _, sku, _ in wanted if sku}
        by_barcode = {
            variant.barcode: variant
            for variant in ProductVariant.objects.filter(tenant=tenant, barcode__in=barcodes).select_related("product")
        }
        # A product's extra barcodes count too (F-28).
        from apps.catalog.services import card_service

        extra = card_service.variant_ids_for(tenant, barcodes - set(by_barcode))
        if extra:
            found = ProductVariant.objects.filter(tenant=tenant, pk__in=extra.values()).select_related("product").in_bulk()
            by_barcode.update({code: found[variant_id] for code, variant_id in extra.items() if variant_id in found})
        by_sku = {
            variant.sku: variant
            for variant in ProductVariant.objects.filter(tenant=tenant, sku__in=skus).select_related("product")
        }
        counts = {}
        for number, barcode, sku, quantity in wanted:
            variant = by_barcode.get(barcode) or by_sku.get(sku)
            if variant is None:
                label = " / ".join(part for part in (barcode and f"shtrix-kod {barcode}", sku and f"SKU {sku}") if part)
                problems.append({"row": number, "message": f"{label} bo‘yicha tovar topilmadi."})
                continue
            total = counts.get(variant, Decimal("0")) + quantity
            try:
                cls._check_count(variant, quantity)
                cls._check_count(variant, total)
            except WarehouseDocumentError as exc:
                problems.append({"row": number, "message": str(exc)})
                continue
            counts[variant] = total
        if problems:
            problems.sort(key=lambda problem: problem["row"])
            raise StocktakeImportError(
                f"Faylda {len(problems)} ta xato qator bor; hech narsa yozilmadi. Tuzatib qayta yuklang.", problems
            )
        if not counts:
            raise StocktakeImportError("Faylda sanalgan miqdori yozilgan qator yo‘q.")
        return counts

    @classmethod
    @transaction.atomic
    def apply_counts(cls, document, *, user, counts, mode="set"):
        """Write the counts read from a file: ``set`` replaces a product's count, ``add``
        adds to it. All or nothing."""
        if mode not in ("add", "set"):
            raise WarehouseDocumentError("Import usuli add yoki set bo‘lsin.")
        document = cls._locked_draft(document)
        variant_ids = [variant.pk for variant in counts]
        existing = {line.product_variant_id: line for line in document.lines.filter(product_variant_id__in=variant_ids)}
        new_count = sum(1 for variant in counts if variant.pk not in existing)
        if document.lines.count() + new_count > MAX_STOCKTAKE_LINES:
            raise WarehouseDocumentError(
                f"Bitta inventarizatsiyada ko‘pi bilan {MAX_STOCKTAKE_LINES} ta tovar bo‘ladi. "
                "Omborni kategoriyalar bo‘yicha qismlarga bo‘ling."
            )
        expected = stock_quantities(document.tenant, variant_ids)
        now = timezone.now()
        position = cls._next_position(document)
        created, updated = [], []
        for variant, quantity in counts.items():
            line = existing.get(variant.pk)
            counted = quantity + (line.quantity if line is not None and mode == "add" else Decimal("0"))
            cls._check_count(variant, counted)
            if line is None:
                created.append(
                    WarehouseDocumentLine(
                        document=document,
                        position=position + len(created),
                        product_variant=variant,
                        quantity=counted,
                        expected_quantity=expected.get(variant.pk, Decimal("0")),
                        counted_by=user,
                        counted_at=now,
                    )
                )
            else:
                line.quantity = counted
                line.expected_quantity = expected.get(variant.pk, Decimal("0"))
                line.counted_by = user
                line.counted_at = now
                updated.append(line)
        WarehouseDocumentLine.objects.bulk_create(created)
        WarehouseDocumentLine.objects.bulk_update(
            updated, ["quantity", "expected_quantity", "counted_by", "counted_at"], batch_size=500
        )
        WarehouseDocument.objects.filter(pk=document.pk).update(updated_at=now)
        return {"added": len(created), "updated": len(updated)}

    # -- completion ----------------------------------------------------------

    @staticmethod
    def differences(document):
        """How many counted products differ from the system, i.e. how many stock
        corrections completing the stocktake will write."""
        return document.lines.exclude(quantity=F("expected_quantity")).count()

    @classmethod
    @transaction.atomic
    def queue_completion(cls, document, *, user):
        """Mark a large stocktake for completion by a background worker. Until the
        worker finishes, nothing may change the draft."""
        document = cls._locked_draft(document)
        if not document.lines.exists():
            raise WarehouseDocumentError("Inventarizatsiyada kamida bitta sanalgan tovar bo‘lishi kerak.")
        document.completion_started_at = timezone.now()
        document.completion_error = ""
        document.save(update_fields=["completion_started_at", "completion_error", "updated_at"])
        return document

    @staticmethod
    def record_failure(document_id, message):
        """A background completion failed: free the draft and keep the reason for the user."""
        WarehouseDocument.objects.filter(pk=document_id, status=WarehouseDocument.STATUS_DRAFT).update(
            completion_started_at=None, completion_error=message, updated_at=timezone.now()
        )

    @staticmethod
    def _note(document, line):
        parts = [
            f"Inventarizatsiya {document.display_number}",
            f"sanaldi {_plain(line.quantity)}, kutilgan {_plain(line.expected_quantity)}",
        ]
        if line.note:
            parts.append(line.note)
        return " | ".join(parts)

    @classmethod
    @transaction.atomic
    def complete(cls, document, *, user, queued=False):
        """Write one stock correction per differing line, all or nothing. ``queued`` is
        the background worker finishing a completion the user asked for."""
        document = cls._locked_draft(document, allow_completing=queued)
        lines = list(document.lines.select_related("product_variant", "product_variant__product"))
        if not lines:
            raise WarehouseDocumentError("Inventarizatsiyada kamida bitta sanalgan tovar bo‘lishi kerak.")
        costs = dict(
            Stock.objects.filter(
                tenant_id=document.tenant_id, product_variant_id__in=[line.product_variant_id for line in lines]
            ).values_list("product_variant_id", "last_cost_price")
        )
        # A fixed lock order (by product) avoids deadlocks with other writers.
        for line in sorted(lines, key=lambda row: (row.product_variant_id, row.position)):
            difference = line.quantity - line.expected_quantity
            update = ["cost_price"]
            if difference == 0:
                line.cost_price = costs.get(line.product_variant_id)
                line.save(update_fields=update)
                continue
            direction = "in" if difference > 0 else "out"
            label = f"{line.position}-qator ({line.product_variant})"
            try:
                movement = StockService.adjust(
                    tenant=document.tenant,
                    product_variant=line.product_variant,
                    quantity=abs(difference),
                    direction=direction,
                    created_by=user,
                    note=cls._note(document, line),
                )
            except StockServiceError as exc:
                available = Stock.objects.filter(
                    tenant_id=document.tenant_id, product_variant_id=line.product_variant_id
                ).values_list("quantity", flat=True).first()
                if direction == "out" and available is not None and available < abs(difference):
                    raise WarehouseDocumentError(
                        f"{label}: sanalgandan keyin qoldiq {_plain(available)} bo‘lib qoldi, "
                        f"{_plain(abs(difference))} kamomadni yozib bo‘lmaydi. Bu tovarni qayta sanang."
                    ) from None
                raise WarehouseDocumentError(f"{label}: {exc}") from None
            line.movement = movement
            update.append("movement")
            if direction == "out":
                line.cost_price = WarehouseDocumentService._consumed_cost(movement)
            else:
                line.cost_price = costs.get(line.product_variant_id)
            line.save(update_fields=update)
        document.status = WarehouseDocument.STATUS_COMPLETED
        document.completed_by = user
        document.completed_at = timezone.now()
        document.completion_started_at = None
        document.completion_error = ""
        document.save()
        summary, sale, cost = stocktake_summary(document)
        AuditService.log(
            action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE,
            actor=user,
            tenant=document.tenant,
            target_model="WarehouseDocument",
            target_id=str(document.pk),
            changes={
                "number": document.display_number,
                "kind": document.kind,
                "lines": len(lines),
                "shortage_lines": summary["shortage_lines"],
                "surplus_lines": summary["surplus_lines"],
                "shortage_cost": {currency: str(amount) for currency, amount in cost["shortage"].items()},
                "surplus_cost": {currency: str(amount) for currency, amount in cost["surplus"].items()},
            },
            description=(
                f"Inventarizatsiya {document.display_number} yakunlandi: {len(lines)} tovar, "
                f"{summary['shortage_lines']} kamomad, {summary['surplus_lines']} ortiqcha"
            ),
        )
        return document
