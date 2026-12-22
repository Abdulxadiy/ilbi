import re
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from apps.catalog.services.price_service import LINE_PRICE_FIELDS, PriceService
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.cashbox.services.cashbox_service import CashboxService, CashboxServiceError
from apps.inventory.models import Stock, StockBatch, SupplierLedgerEntry, WarehouseDocument, WarehouseDocumentLine

from .stock_service import StockService, StockServiceError, whole_pieces_error
from .supplier_ledger_service import CURRENCIES, METHODS, SupplierLedgerError, SupplierLedgerService

MAX_LINES = 500
KIND_PERMISSIONS = {
    WarehouseDocument.KIND_INTAKE: "inventory.add_stock_intake",
    WarehouseDocument.KIND_SUPPLIER_RETURN: "inventory.adjust_stock",
    WarehouseDocument.KIND_WRITE_OFF: "inventory.adjust_stock",
    WarehouseDocument.KIND_STOCKTAKE: "inventory.adjust_stock",
    # F-12: assembling a bundle moves stock inside the shop, like a correction does.
    WarehouseDocument.KIND_ASSEMBLE: "inventory.adjust_stock",
    WarehouseDocument.KIND_DISASSEMBLE: "inventory.adjust_stock",
}
_NOT_ENOUGH = re.compile(r"Not enough stock: ([\d.]+) available, ([\d.]+) requested\.")
PAYMENT_FIELDS = ("payment_terms", "payment_method", "paid_now_amount", "paid_now_currency")
COMPLETING = "Inventarizatsiya yakunlanmoqda. Tugaguncha uni o‘zgartirib bo‘lmaydi; biroz kuting."


class WarehouseDocumentError(Exception):
    """A document cannot be saved or completed as it stands. The message is for the user."""


def _plain(value):
    text = format(value.normalize(), "f") if isinstance(value, Decimal) else str(value)
    return text.rstrip("0").rstrip(".") if "." in text else text


def _user_message(exc):
    text = str(exc)
    match = _NOT_ENOUGH.fullmatch(text)
    if match:
        return f"omborda {_plain(Decimal(match[1]))} bor, {_plain(Decimal(match[2]))} chiqarilmoqda."
    return text


class WarehouseDocumentService:
    @staticmethod
    def required_permission(kind):
        try:
            return KIND_PERMISSIONS[kind]
        except KeyError:
            raise WarehouseDocumentError("Hujjat turi noto‘g‘ri.") from None

    # -- drafts -----------------------------------------------------------

    @classmethod
    def _check_lines(cls, kind, lines, *, tenant=None):
        if len(lines) > MAX_LINES:
            raise WarehouseDocumentError(f"Bitta hujjatda ko‘pi bilan {MAX_LINES} ta qator bo‘lishi mumkin.")
        if kind in WarehouseDocument.BUNDLE_KINDS and len(lines) != 1:
            raise WarehouseDocumentError("To‘plam hujjatida bitta qator bo‘ladi: to‘plam va soni.")
        new_prices = {}
        for position, line in enumerate(lines, start=1):
            variant = line["product_variant"]
            label = f"{position}-qator ({variant})"
            quantity = line["quantity"]
            if quantity <= 0:
                raise WarehouseDocumentError(f"{label}: miqdor noldan katta bo‘lishi kerak.")
            message = whole_pieces_error(variant, quantity)
            if message:
                raise WarehouseDocumentError(f"{label}: “dona” tovar miqdori butun son bo‘lishi kerak.")
            batch = line.get("batch")
            prices = {field: line.get(field) for field in LINE_PRICE_FIELDS if line.get(field) is not None}
            if prices and kind != WarehouseDocument.KIND_INTAKE:
                raise WarehouseDocumentError(f"{label}: yangi sotuv narxi faqat kirim hujjatida yoziladi.")
            if prices:
                earlier = new_prices.setdefault(variant.pk, prices)
                if earlier != prices:
                    raise WarehouseDocumentError(
                        f"{label}: shu tovarning boshqa qatorida yangi narx boshqacha. Narxni bitta qilib yozing."
                    )
            if kind == WarehouseDocument.KIND_INTAKE:
                if batch is not None:
                    raise WarehouseDocumentError(f"{label}: kirimda mavjud partiya tanlanmaydi.")
                if line.get("reason"):
                    raise WarehouseDocumentError(f"{label}: sabab faqat hisobdan chiqarishda yoziladi.")
            else:
                if line.get("batch_code") or line.get("expires_on"):
                    raise WarehouseDocumentError(f"{label}: yangi partiya faqat kirimda yoziladi.")
                if line.get("cost_price") is not None:
                    raise WarehouseDocumentError(f"{label}: chiqim qiymati partiyalardan olinadi.")
                if batch is not None and (
                    batch.product_variant_id != variant.pk or batch.tenant_id != variant.tenant_id
                ):
                    raise WarehouseDocumentError(f"{label}: partiya shu tovarga tegishli emas.")
                if kind != WarehouseDocument.KIND_WRITE_OFF and line.get("reason"):
                    raise WarehouseDocumentError(f"{label}: sabab faqat hisobdan chiqarishda yoziladi.")
            if kind in WarehouseDocument.BUNDLE_KINDS:
                if kind == WarehouseDocument.KIND_ASSEMBLE and batch is not None:
                    raise WarehouseDocumentError(f"{label}: to‘plam yig‘ishda partiya tanlanmaydi.")
                # The recipe is read now as well, so a person is told before they save that
                # the product is not a bundle or that its recipe has been stopped.
                from .bundle_assembly import BundleDocumentError, check_line

                try:
                    recipe, _ = check_line(tenant or variant.tenant, variant, quantity, label)
                except BundleDocumentError as exc:
                    raise WarehouseDocumentError(str(exc)) from None
                line["bundle_revision"] = recipe.revision

    @staticmethod
    def _replace_lines(document, lines):
        # A client that may not see purchase prices sends a saved line back with its
        # id and without "cost_price"; that line keeps the price already entered.
        previous = {line.pk: line for line in document.lines.all()}
        document.lines.all().delete()

        def kept_value(line, field):
            if field in line:
                return line[field]
            kept = previous.get(line.get("id"))
            if kept is not None and kept.product_variant_id == line["product_variant"].pk:
                return getattr(kept, field)
            return None

        def cost_of(line):
            return kept_value(line, "cost_price")

        def revision_of(line):
            # Only ``_check_lines`` puts this on the line, and only after reading the recipe,
            # so a client cannot choose which revision its document was written against.
            if document.kind in WarehouseDocument.BUNDLE_KINDS:
                return line.get("bundle_revision")
            return None

        WarehouseDocumentLine.objects.bulk_create(
            [
                WarehouseDocumentLine(
                    document=document,
                    position=position,
                    product_variant=line["product_variant"],
                    quantity=line["quantity"],
                    cost_price=cost_of(line),
                    batch_code=(line.get("batch_code") or "").strip(),
                    expires_on=line.get("expires_on"),
                    batch=line.get("batch"),
                    reason=line.get("reason") or "",
                    note=(line.get("note") or "").strip(),
                    bundle_revision=revision_of(line),
                    # A client that may not change prices sends lines without them; they keep theirs.
                    **{field: kept_value(line, field) for field in LINE_PRICE_FIELDS},
                )
                for position, line in enumerate(lines, start=1)
            ]
        )

    @staticmethod
    def _check_supplier(document_tenant, kind, supplier):
        if supplier is None:
            return
        if supplier.tenant_id != document_tenant.pk:
            raise WarehouseDocumentError("Ta’minotchi shu do‘konga tegishli emas.")
        if kind == WarehouseDocument.KIND_WRITE_OFF:
            raise WarehouseDocumentError("Hisobdan chiqarish hujjatida ta’minotchi bo‘lmaydi.")
        if kind == WarehouseDocument.KIND_STOCKTAKE:
            raise WarehouseDocumentError(
                "Inventarizatsiyada ta’minotchi tanlanmaydi; uning tovarlarini sanash uchun qismni tanlang."
            )
        if kind in WarehouseDocument.BUNDLE_KINDS:
            raise WarehouseDocumentError("To‘plam hujjatida ta’minotchi bo‘lmaydi: tovar do‘kon ichida ko‘chadi.")
        if not supplier.is_active:
            raise WarehouseDocumentError("Ta’minotchi arxivlangan. Avval uni tiklang.")

    @staticmethod
    def _check_scope(tenant, kind, scope_category, scope_supplier):
        if scope_category is None and scope_supplier is None:
            return
        if kind != WarehouseDocument.KIND_STOCKTAKE:
            raise WarehouseDocumentError("Qism (kategoriya yoki ta’minotchi) faqat inventarizatsiyada tanlanadi.")
        if scope_category is not None and scope_supplier is not None:
            raise WarehouseDocumentError("Qism uchun kategoriya yoki ta’minotchidan bittasini tanlang.")
        if scope_category is not None and scope_category.tenant_id != tenant.pk:
            raise WarehouseDocumentError("Kategoriya shu do‘konga tegishli emas.")
        if scope_supplier is not None and scope_supplier.tenant_id != tenant.pk:
            raise WarehouseDocumentError("Ta’minotchi shu do‘konga tegishli emas.")

    @staticmethod
    def _refuse_stocktake_lines(kind, lines):
        # Even an empty list: replacing a stocktake's lines would wipe what people counted.
        if kind == WarehouseDocument.KIND_STOCKTAKE and lines is not None:
            raise WarehouseDocumentError("Inventarizatsiya qatorlari sanash orqali yoziladi.")

    @classmethod
    @transaction.atomic
    def create_draft(
        cls,
        *,
        tenant,
        kind,
        created_by,
        supplier=None,
        invoice_number="",
        invoice_date=None,
        payment_due_on=None,
        note="",
        lines=(),
        scope_category=None,
        scope_supplier=None,
        payment=None,
    ):
        cls.required_permission(kind)
        lines = list(lines)
        cls._check_supplier(tenant, kind, supplier)
        cls._check_due_date(kind, payment_due_on)
        cls._check_scope(tenant, kind, scope_category, scope_supplier)
        cls._refuse_stocktake_lines(kind, lines or None)
        cls._check_lines(kind, lines, tenant=tenant)
        payment = cls._clean_payment(kind, supplier, payment or {})
        from apps.tenants.models import Tenant

        # The tenant row lock serializes numbering, exactly as sale receipt numbers do.
        Tenant.objects.select_for_update(of=("self",)).get(pk=tenant.pk)
        last = WarehouseDocument.objects.filter(tenant=tenant, kind=kind).aggregate(n=Max("number"))["n"] or 0
        document = WarehouseDocument.objects.create(
            tenant=tenant,
            kind=kind,
            number=last + 1,
            supplier=supplier,
            invoice_number=(invoice_number or "").strip(),
            invoice_date=invoice_date,
            payment_due_on=payment_due_on,
            note=(note or "").strip(),
            scope_category=scope_category,
            scope_supplier=scope_supplier,
            created_by=created_by,
            **payment,
        )
        cls._replace_lines(document, lines)
        return document

    @staticmethod
    def _check_due_date(kind, payment_due_on):
        if payment_due_on is not None and kind != WarehouseDocument.KIND_INTAKE:
            raise WarehouseDocumentError("To‘lov muddati faqat kirim hujjatida yoziladi.")

    @staticmethod
    def _clean_payment(kind, supplier, payment):
        """The payment fields as they are stored: only what the chosen terms use.

        An intake without a supplier owes nobody, so it keeps no terms at all."""
        terms = payment.get("payment_terms") or ""
        if terms and kind != WarehouseDocument.KIND_INTAKE:
            raise WarehouseDocumentError("Nasiya yoki naqd faqat kirim hujjatida belgilanadi.")
        clean = {"payment_terms": "", "payment_method": "", "paid_now_amount": None, "paid_now_currency": ""}
        if supplier is None or not terms:
            return clean
        clean["payment_terms"] = terms
        if terms not in WarehouseDocument.PAID_NOW_TERMS:
            return clean
        method = payment.get("payment_method") or ""
        if method not in METHODS:
            raise WarehouseDocumentError("To‘lov usulini tanlang: kassadan naqd, karta, bank yoki boshqa.")
        clean["payment_method"] = method
        if terms == WarehouseDocument.TERMS_PARTIAL:
            amount, currency = payment.get("paid_now_amount"), payment.get("paid_now_currency")
            if amount is None or amount <= 0:
                raise WarehouseDocumentError("Hozir to‘langan summani kiriting.")
            if currency not in CURRENCIES:
                raise WarehouseDocumentError("To‘langan summaning valyutasini tanlang.")
            clean["paid_now_amount"], clean["paid_now_currency"] = amount, currency
        return clean

    @staticmethod
    def _paid_now(document, totals):
        """{currency: amount} paid as the goods are taken, checked against their value."""
        if document.payment_terms == WarehouseDocument.TERMS_PAID:
            return {currency: amount for currency, amount in totals.items() if amount}
        if document.payment_terms != WarehouseDocument.TERMS_PARTIAL:
            return {}
        currency, amount = document.paid_now_currency, document.paid_now_amount
        total = totals.get(currency, Decimal("0"))
        if amount > total:
            raise WarehouseDocumentError(
                f"Hozir to‘langan summa ({_plain(amount)} {currency}) qabul summasidan "
                f"({_plain(total)} {currency}) ko‘p. Summani tuzating."
            )
        return {currency: amount}

    @staticmethod
    def _locked(document, *, allow_completing=False):
        """The draft, locked for this transaction. A stocktake that a worker is completing
        is refused before waiting for its lock, which the worker holds until it is done."""
        if not allow_completing and document.kind == WarehouseDocument.KIND_STOCKTAKE:
            fresh = WarehouseDocument.objects.only("status", "completion_started_at").get(pk=document.pk)
            if fresh.completion_pending:
                raise WarehouseDocumentError(COMPLETING)
        locked = WarehouseDocument.objects.select_for_update().get(pk=document.pk, tenant_id=document.tenant_id)
        if locked.status != WarehouseDocument.STATUS_DRAFT:
            raise WarehouseDocumentError(
                "Hujjat yakunlangan yoki bekor qilingan. Uni o‘zgartirib bo‘lmaydi; xatoni yangi hujjat bilan tuzating."
            )
        if not allow_completing and locked.completion_pending:
            raise WarehouseDocumentError(COMPLETING)
        return locked

    @classmethod
    @transaction.atomic
    def update_draft(cls, document, *, fields, lines=None):
        document = cls._locked(document)
        if "supplier" in fields:
            cls._check_supplier(document.tenant, document.kind, fields["supplier"])
            document.supplier = fields["supplier"]
        for name in ("invoice_number", "note"):
            if name in fields:
                setattr(document, name, (fields[name] or "").strip())
        if "invoice_date" in fields:
            document.invoice_date = fields["invoice_date"]
        if "payment_due_on" in fields:
            cls._check_due_date(document.kind, fields["payment_due_on"])
            document.payment_due_on = fields["payment_due_on"]
        if "supplier" in fields or any(name in fields for name in PAYMENT_FIELDS):
            payment = {name: fields.get(name, getattr(document, name)) for name in PAYMENT_FIELDS}
            for name, value in cls._clean_payment(document.kind, document.supplier, payment).items():
                setattr(document, name, value)
        if "scope_category" in fields or "scope_supplier" in fields:
            category = fields.get("scope_category", document.scope_category)
            supplier = fields.get("scope_supplier", document.scope_supplier)
            # Choosing one part replaces the other, so a client can switch with one field.
            if "scope_category" in fields and fields["scope_category"] is not None and "scope_supplier" not in fields:
                supplier = None
            if "scope_supplier" in fields and fields["scope_supplier"] is not None and "scope_category" not in fields:
                category = None
            cls._check_scope(document.tenant, document.kind, category, supplier)
            document.scope_category, document.scope_supplier = category, supplier
        if lines is not None:
            lines = list(lines)
            cls._refuse_stocktake_lines(document.kind, lines)
            cls._check_lines(document.kind, lines, tenant=document.tenant)
            cls._replace_lines(document, lines)
        document.save()
        return document

    # -- completion ---------------------------------------------------------

    @staticmethod
    def _movement_note(document, line):
        parts = [f"Hujjat {document.display_number}"]
        if document.supplier_name:
            parts.append(f"Ta’minotchi: {document.supplier_name}")
        if document.invoice_number:
            parts.append(f"Faktura: {document.invoice_number}")
        if line.reason:
            parts.append(line.get_reason_display())
        if line.note:
            parts.append(line.note)
        return " | ".join(parts)

    @staticmethod
    def _consumed_cost(movement):
        return consumed_cost(movement)

    @classmethod
    @transaction.atomic
    def complete(cls, document, *, user):
        if document.kind == WarehouseDocument.KIND_STOCKTAKE:
            from .stocktake_service import StocktakeService

            return StocktakeService.complete(document, user=user)
        if document.kind in WarehouseDocument.BUNDLE_KINDS:
            from .bundle_assembly import complete as complete_bundle

            return complete_bundle(document, user=user)
        document = cls._locked(document)
        lines = list(document.lines.select_related("product_variant", "product_variant__product", "batch"))
        if not lines:
            raise WarehouseDocumentError("Hujjatda kamida bitta qator bo‘lishi kerak.")
        if document.supplier_id:
            cls._check_supplier(document.tenant, document.kind, document.supplier)
        if document.kind == WarehouseDocument.KIND_SUPPLIER_RETURN and not document.supplier_id:
            raise WarehouseDocumentError("Qaytarish hujjatida ta’minotchini tanlang.")
        document.supplier_name = document.supplier.name if document.supplier_id else ""
        kind = document.kind
        paid_now = {}
        if kind == WarehouseDocument.KIND_INTAKE and document.supplier_id:
            document.payment_terms = document.payment_terms or WarehouseDocument.TERMS_CREDIT
            paid_now = cls._paid_now(document, document_cost_totals(lines))
            if paid_now and document.payment_method == SupplierLedgerEntry.METHOD_CASH:
                # Taken before any stock row, in the order every sale uses (tenant, shift, stock),
                # so a delivery paid from the till cannot deadlock with a sale.
                try:
                    CashboxService.lock_open_shift(document.tenant)
                except CashboxServiceError as exc:
                    raise WarehouseDocumentError(f"Kassadan naqd to‘lab bo‘lmadi. {exc}") from None
        # A fixed lock order (variant, then position) avoids deadlocks with other writers.
        for line in sorted(lines, key=lambda row: (row.product_variant_id, row.position)):
            label = f"{line.position}-qator ({line.product_variant})"
            note = cls._movement_note(document, line)
            try:
                if kind == WarehouseDocument.KIND_INTAKE:
                    if line.cost_price is None:
                        raise WarehouseDocumentError(f"{label}: kirim narxini kiriting.")
                    movement = StockService.intake(
                        tenant=document.tenant,
                        product_variant=line.product_variant,
                        quantity=line.quantity,
                        cost_price=line.cost_price,
                        created_by=user,
                        note=note,
                        batch_code=line.batch_code,
                        expires_on=line.expires_on,
                        supplier=document.supplier_name,
                    )
                elif kind == WarehouseDocument.KIND_SUPPLIER_RETURN:
                    movement = StockService.supplier_return(
                        tenant=document.tenant,
                        product_variant=line.product_variant,
                        quantity=line.quantity,
                        created_by=user,
                        note=note,
                        batch_id=line.batch_id,
                        supplier=document.supplier_name,
                    )
                else:
                    movement = StockService.write_off(
                        tenant=document.tenant,
                        product_variant=line.product_variant,
                        quantity=line.quantity,
                        created_by=user,
                        note=note,
                        batch_id=line.batch_id,
                    )
            except StockServiceError as exc:
                raise WarehouseDocumentError(f"{label}: {_user_message(exc)}") from None
            except StockBatch.DoesNotExist:
                raise WarehouseDocumentError(f"{label}: tanlangan partiya topilmadi.") from None
            line.movement = movement
            update = ["movement"]
            if kind != WarehouseDocument.KIND_INTAKE:
                line.cost_price = cls._consumed_cost(movement)
                update.append("cost_price")
            line.save(update_fields=update)
        if kind == WarehouseDocument.KIND_INTAKE:
            # The new sale prices the lines carry (F-13), recorded with the document's number.
            PriceService.apply_intake(document, lines, actor=user)
        document.status = WarehouseDocument.STATUS_COMPLETED
        document.completed_by = user
        document.completed_at = timezone.now()
        document.save()
        totals = document_cost_totals(lines)
        # An intake adds its value to what the shop owes the supplier; a return takes it off.
        SupplierLedgerService.record_document(document, totals, user)
        for currency, amount in sorted(paid_now.items()):
            try:
                SupplierLedgerService.pay(
                    document.supplier, actor=user, amount=amount, currency=currency,
                    method=document.payment_method, document=document,
                )
            except SupplierLedgerError as exc:
                raise WarehouseDocumentError(" ".join(str(text) for text in exc.errors.values())) from None
        AuditService.log(
            action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE,
            actor=user,
            tenant=document.tenant,
            target_model="WarehouseDocument",
            target_id=str(document.pk),
            changes={
                "number": document.display_number,
                "kind": kind,
                "lines": len(lines),
                "supplier": document.supplier_name,
                "cost_totals": {currency: str(amount) for currency, amount in totals.items()},
                "payment_terms": document.payment_terms,
                "paid_now": {currency: str(amount) for currency, amount in paid_now.items()},
            },
            description=f"{document.get_kind_display()} {document.display_number} yakunlandi ({len(lines)} qator)",
        )
        return document

    @classmethod
    @transaction.atomic
    def cancel(cls, document, *, user, reason=""):
        document = cls._locked(document)
        document.status = WarehouseDocument.STATUS_CANCELLED
        document.cancelled_by = user
        document.cancelled_at = timezone.now()
        document.cancel_reason = (reason or "").strip()
        document.save()
        AuditService.log(
            action=AuditAction.WAREHOUSE_DOCUMENT_CANCEL,
            actor=user,
            tenant=document.tenant,
            target_model="WarehouseDocument",
            target_id=str(document.pk),
            changes={"number": document.display_number, "kind": document.kind, "reason": document.cancel_reason},
            description=f"{document.get_kind_display()} {document.display_number} qoralamasi bekor qilindi",
        )
        return document


def consumed_cost(movement):
    """Average cost of the batches an outgoing movement took, or the last known cost."""
    total = Decimal("0")
    for allocation in movement.batch_allocations.select_related("batch"):
        if allocation.batch.cost_price is None:
            total = None
            break
        total += allocation.quantity * allocation.batch.cost_price
    if total is not None and movement.quantity:
        return (total / movement.quantity).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    stock = Stock.objects.filter(
        tenant_id=movement.tenant_id, product_variant_id=movement.product_variant_id
    ).first()
    return stock.last_cost_price if stock else None


def line_unit_cost(line, stock_costs=None):
    """The cost used for a line's value: its own (intake, or a completed outgoing line),
    otherwise an estimate from the chosen batch or the variant's last cost."""
    if line.cost_price is not None:
        return line.cost_price
    if line.document.kind == WarehouseDocument.KIND_INTAKE or line.movement_id:
        return None
    if line.batch_id and line.batch is not None and line.batch.cost_price is not None:
        return line.batch.cost_price
    if stock_costs is not None:
        return stock_costs.get(line.product_variant_id)
    stock = Stock.objects.filter(
        tenant_id=line.product_variant.tenant_id, product_variant_id=line.product_variant_id
    ).first()
    return stock.last_cost_price if stock else None


def document_cost_totals(lines, stock_costs=None):
    totals = {}
    for line in lines:
        cost = line_unit_cost(line, stock_costs)
        if cost is None:
            continue
        currency = line.product_variant.currency
        totals[currency] = totals.get(currency, Decimal("0")) + line_cost(line.quantity, cost)
    return totals


def line_cost(quantity, unit_cost):
    """A line's value in cents, rounded half up like PostgreSQL's ROUND, so a list
    summed in SQL, the document and the supplier's balance all show the same sum."""
    return (quantity * unit_cost).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
