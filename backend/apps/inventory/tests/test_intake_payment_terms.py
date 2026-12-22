"""An intake says how the goods were taken: on credit, paid at once, or part paid (v2.2.3)."""
import io
import uuid
from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.cashbox.models import CashExpense, CashShift
from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Stock, Supplier, SupplierLedgerEntry, WarehouseDocument
from tests.excel import table
from tests.factories import ProductVariantFactory

from .test_supplier_ledger import client_for, staff_with

pytestmark = pytest.mark.django_db

DOCS = "/api/v1/inventory/documents/"
SUPPLIERS = "/api/v1/inventory/supplier-directory/"
PAY_RIGHTS = (
    "inventory.view_stock", "inventory.add_stock_intake", "inventory.view_supplier", "inventory.pay_supplier",
    "catalog.view_cost_price",
)


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def supplier(tenant):
    return Supplier.objects.create(tenant=tenant, name="Baraka Savdo")


def variant(tenant, **extra):
    return ProductVariantFactory(product__category__tenant=tenant, **extra)


def draft(client, supplier, lines, **extra):
    return client.post(
        DOCS,
        {
            "kind": "intake",
            "supplier_id": supplier.pk if supplier else None,
            "lines": [
                {"product_variant_id": item.pk, "quantity": str(quantity), "cost_price": str(cost)}
                for item, quantity, cost in lines
            ],
            **extra,
        },
        format="json",
    )


def complete(client, document_id, **body):
    return client.post(f"{DOCS}{document_id}/complete/", body, format="json")


def balances(client, supplier):
    return client.get(f"{SUPPLIERS}{supplier.pk}/").data["balances"]


def test_credit_is_the_default_and_goes_onto_the_balance(owner_client, tenant, supplier):
    item = variant(tenant)
    plain = draft(owner_client, supplier, [(item, 2, "5000")])
    assert plain.status_code == 201 and plain.data["payment_terms"] == ""
    done = complete(owner_client, plain.data["id"])
    assert (done.data["payment_terms"], done.data["payment_status"]) == ("credit", "unpaid")
    chosen = draft(owner_client, supplier, [(item, 1, "5000")], payment_terms="credit", payment_method="cash",
                   paid_now_amount="100", paid_now_currency="UZS")
    # Credit keeps no payment fields, whatever a client sent with it.
    assert (chosen.data["payment_method"], chosen.data["paid_now_amount"]) == ("", None)
    assert complete(owner_client, chosen.data["id"]).data["payment_status"] == "unpaid"
    assert balances(owner_client, supplier) == {"UZS": "15000.00"}
    assert not SupplierLedgerEntry.objects.filter(kind="payment").exists()


def test_paid_from_the_till_writes_the_expense_with_the_goods(owner_client, tenant, supplier):
    local, imported = variant(tenant), variant(tenant, product__category__currency="USD")
    created = draft(owner_client, supplier, [(local, 3, "7000"), (imported, 2, "15.50")],
                    payment_terms="paid", payment_method="cash")
    assert created.status_code == 201, created.data
    assert not CashExpense.objects.exists()
    key = str(uuid.uuid4())
    done = complete(owner_client, created.data["id"], idempotency_key=key)
    assert done.status_code == 200, done.data
    again = complete(owner_client, created.data["id"], idempotency_key=key)
    assert again.status_code == 200
    assert (done.data["payment_terms"], done.data["payment_status"]) == ("paid", "paid")
    assert done.data["paid_totals"] == {"USD": "31.00", "UZS": "21000.00"}
    assert balances(owner_client, supplier) == {}
    expenses = CashExpense.objects.filter(tenant=tenant).order_by("currency")
    assert [(row.currency, row.amount, row.category) for row in expenses] == [
        ("USD", Decimal("31.00"), "Ta’minotchiga to‘lov"), ("UZS", Decimal("21000.00"), "Ta’minotchiga to‘lov"),
    ]
    assert all(row.note == done.data["display_number"] and row.shift_id for row in expenses)
    payments = SupplierLedgerEntry.objects.filter(kind="payment", document_id=done.data["id"])
    assert payments.count() == 2 and all(row.cash_expense_id for row in payments)
    log = AuditLog.objects.get(action=AuditAction.WAREHOUSE_DOCUMENT_COMPLETE)
    assert log.changes["payment_terms"] == "paid" and log.changes["paid_now"]["UZS"] == "21000.00"


def test_no_open_shift_leaves_the_draft_and_the_stock_alone(owner_client, tenant, supplier):
    item = variant(tenant)
    CashShift.objects.filter(tenant=tenant, closed_at__isnull=True).update(closed_at=timezone.now())
    created = draft(owner_client, supplier, [(item, 3, "7000")], payment_terms="paid", payment_method="cash")
    refused = complete(owner_client, created.data["id"])
    assert refused.status_code == 400 and "smenani oching" in refused.data["detail"]
    assert WarehouseDocument.objects.get(pk=created.data["id"]).status == "draft"
    assert not Stock.objects.filter(product_variant=item, quantity__gt=0).exists()
    assert not SupplierLedgerEntry.objects.exists()
    # A card payment needs no shift.
    changed = owner_client.patch(f"{DOCS}{created.data['id']}/", {"payment_method": "card"}, format="json")
    assert changed.data["payment_terms"] == "paid" and changed.data["payment_method"] == "card"
    assert complete(owner_client, created.data["id"]).data["payment_status"] == "paid"
    assert not CashExpense.objects.exists()


def test_part_paid_leaves_the_rest_as_debt(owner_client, tenant, supplier):
    item = variant(tenant)
    due = (timezone.localdate() + timedelta(days=10)).isoformat()
    created = draft(owner_client, supplier, [(item, 10, "9000")], payment_terms="partial", payment_method="bank",
                    paid_now_amount="40000", paid_now_currency="UZS", payment_due_on=due)
    done = complete(owner_client, created.data["id"])
    assert (done.data["payment_status"], done.data["paid_totals"]) == ("partial", {"UZS": "40000.00"})
    assert balances(owner_client, supplier) == {"UZS": "50000.00"}

    too_much = draft(owner_client, supplier, [(item, 1, "9000")], payment_terms="partial", payment_method="bank",
                     paid_now_amount="9000.01", paid_now_currency="UZS")
    refused = complete(owner_client, too_much.data["id"])
    assert refused.status_code == 400 and "9000.01 UZS" in refused.data["detail"]
    other_money = owner_client.patch(
        f"{DOCS}{too_much.data['id']}/", {"paid_now_amount": "1", "paid_now_currency": "USD"}, format="json")
    assert other_money.status_code == 200
    assert complete(owner_client, too_much.data["id"]).status_code == 400
    assert balances(owner_client, supplier) == {"UZS": "50000.00"}


def test_terms_are_checked_and_need_a_supplier(owner_client, tenant, supplier):
    lines = [(variant(tenant), 1, "1000")]
    for extra in (
        {"payment_terms": "gift"},
        {"payment_terms": "paid"},
        {"payment_terms": "paid", "payment_method": "crypto"},
        {"payment_terms": "partial", "payment_method": "card"},
        {"payment_terms": "partial", "payment_method": "card", "paid_now_amount": "0", "paid_now_currency": "UZS"},
        {"payment_terms": "partial", "payment_method": "card", "paid_now_amount": "10"},
    ):
        assert draft(owner_client, supplier, lines, **extra).status_code == 400, extra
    loose = draft(owner_client, None, lines, payment_terms="paid", payment_method="card")
    assert loose.status_code == 201 and loose.data["payment_terms"] == ""
    kept = draft(owner_client, supplier, lines, payment_terms="paid", payment_method="card")
    cleared = owner_client.patch(f"{DOCS}{kept.data['id']}/", {"supplier_id": None}, format="json")
    assert (cleared.data["payment_terms"], cleared.data["payment_method"]) == ("", "")
    returned = owner_client.post(
        DOCS, {"kind": "supplier_return", "supplier_id": supplier.pk, "payment_terms": "credit", "lines": []},
        format="json")
    assert returned.status_code == 400


def test_paying_at_once_needs_the_payment_rights(owner_client, tenant, supplier):
    lines = [(variant(tenant), 1, "1000")]
    receiver = client_for(staff_with(
        tenant, "inventory.view_stock", "inventory.add_stock_intake", "inventory.view_supplier"))
    assert draft(receiver, supplier, lines, payment_terms="paid", payment_method="card").status_code == 403
    credit = draft(receiver, supplier, lines, payment_terms="credit")
    assert credit.status_code == 201 and "paid_now_amount" not in credit.data
    assert complete(receiver, credit.data["id"]).status_code == 200

    owners = draft(owner_client, supplier, lines, payment_terms="paid", payment_method="cash")
    # Someone else's paid draft: the lines may be edited, but not completed by a person without the right.
    edited = receiver.patch(f"{DOCS}{owners.data['id']}/", {"note": "Tekshirildi"}, format="json")
    assert edited.status_code == 200 and edited.data["payment_terms"] == "paid"
    assert complete(receiver, owners.data["id"]).status_code == 403
    payer = client_for(staff_with(tenant, *PAY_RIGHTS))
    assert draft(payer, supplier, lines, payment_terms="paid", payment_method="cash").status_code == 403
    assert complete(payer, owners.data["id"]).status_code == 403
    assert draft(payer, supplier, lines, payment_terms="paid", payment_method="card").status_code == 201
    cashier = client_for(staff_with(tenant, *PAY_RIGHTS, "cashbox.record_expense"))
    assert complete(cashier, owners.data["id"]).status_code == 200

    clerk = client_for(staff_with(tenant, "inventory.view_stock"))
    row = clerk.get(DOCS).data["results"][0]
    assert not {"payment_terms", "payment_method", "paid_now_amount"} & set(row)
    assert clerk.get(DOCS, {"terms": "paid"}).status_code == 403


def test_documents_are_filtered_and_exported_by_terms(owner_client, tenant, supplier):
    lines = [(variant(tenant), 1, "1000")]
    credit = draft(owner_client, supplier, lines, payment_terms="credit").data["id"]
    paid = draft(owner_client, supplier, lines, payment_terms="paid", payment_method="card").data["id"]
    partial = draft(owner_client, supplier, lines, payment_terms="partial", payment_method="card",
                    paid_now_amount="400", paid_now_currency="UZS").data["id"]
    loose = draft(owner_client, None, lines).data["id"]
    for pk in (credit, paid, partial, loose):
        assert complete(owner_client, pk).status_code == 200
    WarehouseDocument.objects.filter(pk=credit).update(payment_terms="")  # saved before the choice existed

    def ids(**params):
        return {row["id"] for row in owner_client.get(DOCS, params).data["results"]}

    assert ids(terms="paid") == {paid}
    assert ids(terms="credit") == {credit, partial}
    assert ids(terms="all") == {credit, paid, partial, loose}
    assert owner_client.get(DOCS, {"terms": "gift"}).status_code == 400
    exported = owner_client.get(f"{DOCS}export/", {"terms": "credit"})
    assert exported.status_code == 200
    header, rows = table(load_workbook(io.BytesIO(exported.content)).worksheets[0])
    assert sorted(row[header.index("Olingan")] for row in rows) == ["Nasiyaga", "Qisman to‘lab"]


def test_suppliers_owing_us_and_overdue_ones_can_be_found(owner_client, tenant, supplier):
    item = variant(tenant)
    yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
    late = draft(owner_client, supplier, [(item, 1, "5000")], payment_terms="credit", payment_due_on=yesterday)
    assert complete(owner_client, late.data["id"]).status_code == 200
    debtor = Supplier.objects.create(tenant=tenant, name="Qarzdor ta’minotchi")
    bought = draft(owner_client, debtor, [(item, 4, "5000")], payment_terms="paid", payment_method="card")
    assert complete(owner_client, bought.data["id"]).status_code == 200
    # Goods paid for and then sent back: the supplier owes us their value.
    back = owner_client.post(
        DOCS, {"kind": "supplier_return", "supplier_id": debtor.pk,
               "lines": [{"product_variant_id": item.pk, "quantity": "2"}]}, format="json")
    assert complete(owner_client, back.data["id"]).status_code == 200

    def names(balance):
        return [row["name"] for row in owner_client.get(SUPPLIERS, {"balance": balance}).data]

    assert names("owed") == names("overdue") == ["Baraka Savdo"]
    assert names("advance") == ["Qarzdor ta’minotchi"]
    assert owner_client.get(SUPPLIERS, {"balance": "late"}).status_code == 400
    totals = owner_client.get(f"{SUPPLIERS}summary/").data
    assert totals["owed"] == {"UZS": "5000.00"} and totals["advance"] == {"UZS": "10000.00"}
    assert (totals["suppliers_owed"], totals["suppliers_advance"], totals["overdue_documents"]) == (1, 1, 1)

