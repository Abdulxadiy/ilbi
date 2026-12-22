"""What the shop owes each supplier: balances, statements, payments and corrections.

The ledger is a list of signed rows (see ``SupplierLedgerEntry``): a completed
intake adds its value, a supplier return takes its value off, a payment takes the
paid sum off and money the supplier gives back adds it again. A balance is the
sum of the rows, per currency; positive means the shop owes the supplier.
"""
from collections import defaultdict
from datetime import datetime, time
from decimal import Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Max, Q, Sum
from django.utils import timezone

from apps.cashbox.services.cashbox_service import CashboxService, CashboxServiceError
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import SupplierLedgerEntry, WarehouseDocument

CURRENCIES = ("UZS", "USD")
CENT = Decimal("0.01")
MAX_AMOUNT = Decimal("999999999999.99")
STATEMENT_MAX_ROWS = 5000
CASH_EXPENSE_CATEGORY = "Ta’minotchiga to‘lov"
CASH_INCOME_SOURCE = "Ta’minotchidan qaytgan pul"
DIRECTIONS = {
    "payment": SupplierLedgerEntry.KIND_PAYMENT,
    "refund": SupplierLedgerEntry.KIND_REFUND,
}
METHODS = {choice for choice, _label in SupplierLedgerEntry.METHOD_CHOICES}


class SupplierLedgerError(Exception):
    def __init__(self, errors):
        self.errors = errors if isinstance(errors, dict) else {"detail": str(errors)}
        super().__init__(str(self.errors))


def _money(value, field="amount", *, signed=False):
    try:
        raw = Decimal(str(value).strip())
    except (InvalidOperation, TypeError, ValueError):
        raise SupplierLedgerError({field: "Summani raqam bilan kiriting."}) from None
    if not raw.is_finite():
        raise SupplierLedgerError({field: "Summani raqam bilan kiriting."})
    if abs(raw) > MAX_AMOUNT:
        raise SupplierLedgerError({field: "Summa juda katta."})
    amount = raw.quantize(CENT)
    if amount != raw:
        raise SupplierLedgerError({field: "Summada ko‘pi bilan 2 ta kasr raqam bo‘lsin."})
    if signed and amount == 0 or not signed and amount <= 0:
        raise SupplierLedgerError({field: "Summa noldan farq qilsin." if signed else "Summa musbat bo‘lsin."})
    return amount


def balances(tenant, supplier_ids=None):
    """{supplier_id: {currency: Decimal}}; a currency whose rows sum to zero is left out."""
    rows = SupplierLedgerEntry.objects.filter(tenant=tenant)
    if supplier_ids is not None:
        rows = rows.filter(supplier_id__in=list(supplier_ids))
    result = defaultdict(dict)
    for row in rows.values("supplier_id", "currency").annotate(total=Sum("amount")).order_by():
        if row["total"]:
            result[row["supplier_id"]][row["currency"]] = row["total"]
    return result


def summary(tenant):
    """What the shop owes all its suppliers and what suppliers owe the shop (per currency), how
    many suppliers are on each side, and the unpaid part of intakes past their due date."""
    owed, advance = defaultdict(Decimal), defaultdict(Decimal)
    suppliers_owed = suppliers_advance = 0
    for amounts in balances(tenant).values():
        suppliers_owed += any(amount > 0 for amount in amounts.values())
        suppliers_advance += any(amount < 0 for amount in amounts.values())
        for currency, amount in amounts.items():
            if amount > 0:
                owed[currency] += amount
            else:
                advance[currency] += -amount
    overdue, overdue_documents = defaultdict(Decimal), 0
    late = WarehouseDocument.objects.filter(
        tenant=tenant,
        kind=WarehouseDocument.KIND_INTAKE,
        status=WarehouseDocument.STATUS_COMPLETED,
        supplier__isnull=False,
        payment_due_on__lt=timezone.localdate(),
    ).only("pk", "kind", "status", "supplier_id", "payment_due_on")
    for info in document_payments(tenant, late).values():
        if info["status"] == "paid":
            continue
        overdue_documents += 1
        for currency, amount in info["amounts"].items():
            overdue[currency] += amount - info["paid"][currency]
    return {
        "owed": dict(owed),
        "advance": dict(advance),
        "suppliers_owed": suppliers_owed,
        "suppliers_advance": suppliers_advance,
        "overdue": {currency: amount for currency, amount in overdue.items() if amount},
        "overdue_documents": overdue_documents,
    }


def turnover(tenant, supplier_ids, date_from=None, date_to=None):
    """Each supplier's turnover for the shop's days (Tashkent), per currency.

    Returns {(supplier_id, currency): {"opening", "increase", "decrease", "closing",
    "last_payment"}}: the balance before ``date_from``, what raised and lowered it in
    the days (both positive), the balance at the end of ``date_to`` and the time of
    the last payment up to then. A currency with no rows up to ``date_to`` is left out.
    """
    rows = SupplierLedgerEntry.objects.filter(tenant=tenant, supplier_id__in=list(supplier_ids))
    if date_to:
        rows = rows.filter(occurred_at__date__lte=date_to)
    within = Q(occurred_at__date__gte=date_from) if date_from else Q()
    sums = {
        "increase": Sum("amount", filter=within & Q(amount__gt=0)),
        "decrease": Sum("amount", filter=within & Q(amount__lt=0)),
        "closing": Sum("amount"),
        "last_payment": Max("occurred_at", filter=Q(kind=SupplierLedgerEntry.KIND_PAYMENT)),
    }
    if date_from:
        sums["opening"] = Sum("amount", filter=Q(occurred_at__date__lt=date_from))
    result = {}
    for row in rows.values("supplier_id", "currency").annotate(**sums).order_by():
        result[(row["supplier_id"], row["currency"])] = {
            "opening": row.get("opening") or Decimal("0"),
            "increase": row["increase"] or Decimal("0"),
            "decrease": -(row["decrease"] or Decimal("0")),
            "closing": row["closing"] or Decimal("0"),
            "last_payment": row["last_payment"],
        }
    return result


def overdue_by_supplier(tenant, supplier_ids):
    """{(supplier_id, currency): unpaid part of intakes past their due date}, as of today."""
    late = list(WarehouseDocument.objects.filter(
        tenant=tenant,
        kind=WarehouseDocument.KIND_INTAKE,
        status=WarehouseDocument.STATUS_COMPLETED,
        supplier_id__in=list(supplier_ids),
        payment_due_on__lt=timezone.localdate(),
    ).only("pk", "kind", "status", "supplier_id", "payment_due_on"))
    supplier_of = {document.pk: document.supplier_id for document in late}
    result = defaultdict(Decimal)
    for document_id, info in document_payments(tenant, late).items():
        for currency, amount in info["amounts"].items():
            unpaid = amount - info["paid"][currency]
            if unpaid > 0:
                result[(supplier_of[document_id], currency)] += unpaid
    return dict(result)


def document_payments(tenant, documents):
    """How much of each completed intake is paid, per currency.

    A payment made for a named document pays that document first. Every other
    credit (payments without a document, supplier returns, a negative opening
    balance or correction, and what is left of a named payment) pays the oldest
    unpaid amounts first. Returns {document_id: {"amounts", "paid", "status"}}.
    """
    wanted = {
        doc.pk: doc for doc in documents
        if doc.kind == WarehouseDocument.KIND_INTAKE and doc.status == WarehouseDocument.STATUS_COMPLETED
        and doc.supplier_id
    }
    if not wanted:
        return {}
    supplier_ids = {doc.supplier_id for doc in wanted.values()}
    rows = list(
        SupplierLedgerEntry.objects.filter(tenant=tenant, supplier_id__in=supplier_ids)
        .order_by("occurred_at", "pk")
        .values("pk", "supplier_id", "currency", "amount", "kind", "document_id")
    )
    result = {}
    groups = defaultdict(list)
    for row in rows:
        groups[(row["supplier_id"], row["currency"])].append(row)
    for (_supplier, currency), entries in groups.items():
        debits = [row for row in entries if row["amount"] > 0]
        remaining = {row["pk"]: row["amount"] for row in debits}
        by_document = {
            row["document_id"]: row["pk"] for row in debits if row["kind"] == SupplierLedgerEntry.KIND_INTAKE
        }
        pool = Decimal("0")
        for row in entries:
            if row["amount"] >= 0:
                continue
            credit = -row["amount"]
            target = by_document.get(row["document_id"]) if row["kind"] == SupplierLedgerEntry.KIND_PAYMENT else None
            if target is not None:
                used = min(credit, remaining[target])
                remaining[target] -= used
                credit -= used
            pool += credit
        for row in debits:
            if pool <= 0:
                break
            used = min(pool, remaining[row["pk"]])
            remaining[row["pk"]] -= used
            pool -= used
        for row in debits:
            if row["kind"] != SupplierLedgerEntry.KIND_INTAKE or row["document_id"] not in wanted:
                continue
            info = result.setdefault(row["document_id"], {"amounts": {}, "paid": {}})
            info["amounts"][currency] = row["amount"]
            info["paid"][currency] = row["amount"] - remaining[row["pk"]]
    for info in result.values():
        amounts, paid = info["amounts"], info["paid"]
        if all(paid[currency] >= amounts[currency] for currency in amounts):
            info["status"] = "paid"
        elif any(paid[currency] > 0 for currency in amounts):
            info["status"] = "partial"
        else:
            info["status"] = "unpaid"
    return result


def statement(supplier, date_from=None, date_to=None):
    """A reconciliation statement ("akt-sverka"): opening balance, rows with a running
    balance per currency, and the closing balance, for the shop's days (Tashkent)."""
    if date_from and date_to and date_from > date_to:
        raise SupplierLedgerError({"date_from": "Boshlanish sanasi tugash sanasidan keyin bo‘lmasin."})
    rows = SupplierLedgerEntry.objects.filter(tenant=supplier.tenant, supplier=supplier)
    opening = defaultdict(Decimal)
    if date_from:
        before = rows.filter(occurred_at__date__lt=date_from).values("currency").annotate(total=Sum("amount"))
        for row in before.order_by():
            opening[row["currency"]] = row["total"] or Decimal("0")
        rows = rows.filter(occurred_at__date__gte=date_from)
    if date_to:
        rows = rows.filter(occurred_at__date__lte=date_to)
    rows = list(rows.select_related("document", "created_by").order_by("occurred_at", "pk")[: STATEMENT_MAX_ROWS + 1])
    if len(rows) > STATEMENT_MAX_ROWS:
        raise SupplierLedgerError(
            {"date_from": f"Davrda {STATEMENT_MAX_ROWS} dan ortiq yozuv bor. Davrni qisqartiring."}
        )
    running = defaultdict(Decimal, opening)
    increase, decrease = defaultdict(Decimal), defaultdict(Decimal)
    lines = []
    for row in rows:
        running[row.currency] += row.amount
        (increase if row.amount > 0 else decrease)[row.currency] += abs(row.amount)
        lines.append((row, running[row.currency]))
    return {
        "opening": dict(opening),
        "closing": dict(running),
        "increase": dict(increase),
        "decrease": dict(decrease),
        "rows": lines,
    }


def _noon(day):
    return timezone.make_aware(datetime.combine(day, time(12, 0)))


def _clean_note(note, *, required=False):
    note = (note or "").strip()
    if len(note) > 2000:
        raise SupplierLedgerError({"note": "Izoh 2000 belgidan oshmasin."})
    if required and len(note) < 3:
        raise SupplierLedgerError({"note": "Tuzatish sababini yozing."})
    return note


class SupplierLedgerService:
    @staticmethod
    def record_document(document, totals, user):
        """Called inside a document's completion: its value goes onto the supplier's balance."""
        if not document.supplier_id or document.kind not in (
            WarehouseDocument.KIND_INTAKE,
            WarehouseDocument.KIND_SUPPLIER_RETURN,
        ):
            return []
        intake = document.kind == WarehouseDocument.KIND_INTAKE
        rows = [
            SupplierLedgerEntry(
                tenant=document.tenant,
                supplier_id=document.supplier_id,
                kind=SupplierLedgerEntry.KIND_INTAKE if intake else SupplierLedgerEntry.KIND_RETURN,
                currency=currency,
                amount=amount.quantize(CENT) if intake else -amount.quantize(CENT),
                document=document,
                created_by=user,
                occurred_at=document.completed_at or timezone.now(),
            )
            for currency, amount in sorted(totals.items())
            if amount.quantize(CENT)
        ]
        return SupplierLedgerEntry.objects.bulk_create(rows)

    @classmethod
    @transaction.atomic
    def pay(cls, supplier, *, actor, amount, currency, method, direction="payment", document=None, note=""):
        """Money paid to the supplier (``payment``) or given back by them (``refund``).

        Cash goes through the open cash shift as an expense or an income, so the
        Z-report and the drawer agree; a card or bank payment touches no shift.
        """
        if direction not in DIRECTIONS:
            raise SupplierLedgerError({"direction": "Amal turini tanlang."})
        amount = _money(amount)
        if currency not in CURRENCIES:
            raise SupplierLedgerError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        if method not in METHODS:
            raise SupplierLedgerError({"method": "To‘lov usulini tanlang."})
        note = _clean_note(note)
        if document is not None:
            if document.tenant_id != supplier.tenant_id or document.supplier_id != supplier.pk:
                raise SupplierLedgerError({"document_id": "Hujjat shu ta’minotchiniki emas."})
            if document.status != WarehouseDocument.STATUS_COMPLETED:
                raise SupplierLedgerError({"document_id": "Faqat yakunlangan hujjat uchun to‘lanadi."})
            expected = (
                WarehouseDocument.KIND_INTAKE if direction == "payment" else WarehouseDocument.KIND_SUPPLIER_RETURN
            )
            if document.kind != expected:
                raise SupplierLedgerError(
                    {"document_id": "To‘lov kirim hujjatiga, qaytgan pul qaytarish hujjatiga bog‘lanadi."}
                )
        # The cash row names the document, not the supplier: cashbox users without
        # inventory.view_supplier see that row, and supplier names are hidden from them.
        cash_note = " | ".join(part for part in (document.display_number if document else "", note) if part)
        expense = income = None
        if method == SupplierLedgerEntry.METHOD_CASH:
            try:
                if direction == "payment":
                    expense = CashboxService.record_expense(
                        tenant=supplier.tenant, user=actor, amount=amount, currency=currency,
                        category=CASH_EXPENSE_CATEGORY, note=cash_note,
                    )
                else:
                    income = CashboxService.record_income(
                        tenant=supplier.tenant, user=actor, amount=amount, currency=currency,
                        source=CASH_INCOME_SOURCE, note=cash_note,
                    )
            except CashboxServiceError as exc:
                raise SupplierLedgerError({"method": str(exc)}) from None
        kind = DIRECTIONS[direction]
        entry = SupplierLedgerEntry.objects.create(
            tenant=supplier.tenant,
            supplier=supplier,
            kind=kind,
            currency=currency,
            amount=-amount if direction == "payment" else amount,
            method=method,
            document=document,
            cash_expense=expense,
            cash_income=income,
            note=note,
            created_by=actor,
        )
        AuditService.log(
            action=AuditAction.SUPPLIER_PAYMENT,
            actor=actor,
            tenant=supplier.tenant,
            target_model="SupplierLedgerEntry",
            target_id=str(entry.pk),
            changes={
                "supplier": supplier.name,
                "kind": kind,
                "amount": str(amount),
                "currency": currency,
                "method": method,
                "document": document.display_number if document else "",
            },
            description=(
                f"{entry.get_kind_display()}: {supplier.name}, {amount} {currency} ({entry.get_method_display()})"
            ),
        )
        return entry

    @classmethod
    @transaction.atomic
    def correct(cls, supplier, *, actor, amount, currency, kind, note, occurred_on=None):
        """An opening balance or a correction, signed, with a reason. Owner only (checked by the view)."""
        if kind not in (SupplierLedgerEntry.KIND_OPENING, SupplierLedgerEntry.KIND_CORRECTION):
            raise SupplierLedgerError({"kind": "Boshlang‘ich qoldiq yoki tuzatishni tanlang."})
        amount = _money(amount, signed=True)
        if currency not in CURRENCIES:
            raise SupplierLedgerError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        note = _clean_note(note, required=True)
        today = timezone.localdate()
        if occurred_on and occurred_on > today:
            raise SupplierLedgerError({"occurred_on": "Kelajakdagi sana bo‘lmasin."})
        entry = SupplierLedgerEntry.objects.create(
            tenant=supplier.tenant,
            supplier=supplier,
            kind=kind,
            currency=currency,
            amount=amount,
            note=note,
            created_by=actor,
            occurred_at=_noon(occurred_on) if occurred_on and occurred_on != today else timezone.now(),
        )
        AuditService.log(
            action=AuditAction.SUPPLIER_BALANCE_CORRECTION,
            actor=actor,
            tenant=supplier.tenant,
            target_model="SupplierLedgerEntry",
            target_id=str(entry.pk),
            changes={
                "supplier": supplier.name,
                "kind": kind,
                "amount": str(amount),
                "currency": currency,
                "occurred_on": entry.occurred_at.date().isoformat(),
                "note": note,
            },
            description=f"{entry.get_kind_display()}: {supplier.name}, {amount} {currency}",
        )
        return entry
