import io
import uuid
from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.cashbox.models import CashExpense, CashIncome, CashShift
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Supplier, SupplierLedgerEntry, WarehouseDocument
from apps.permissions.models import Permission
from tests.excel import footer, table
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

DOCS = "/api/v1/inventory/documents/"
SUPPLIERS = "/api/v1/inventory/supplier-directory/"


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


def client_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def variant(tenant, **extra):
    return ProductVariantFactory(product__category__tenant=tenant, **extra)


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def supplier(tenant):
    return Supplier.objects.create(tenant=tenant, name="Baraka Savdo", tax_id="301234567")


def complete_intake(client, supplier, lines, **extra):
    payload = {
        "kind": "intake",
        "supplier_id": supplier.pk,
        "lines": [
            {"product_variant_id": item.pk, "quantity": str(quantity), "cost_price": str(cost)}
            for item, quantity, cost in lines
        ],
        **extra,
    }
    created = client.post(DOCS, payload, format="json")
    assert created.status_code == 201, created.data
    done = client.post(f"{DOCS}{created.data['id']}/complete/", format="json")
    assert done.status_code == 200, done.data
    return done.data


def pay(client, supplier, amount, **extra):
    payload = {"amount": str(amount), "currency": "UZS", "method": "card", **extra}
    return client.post(f"{SUPPLIERS}{supplier.pk}/payments/", payload, format="json")


def test_completed_documents_move_the_balance_per_currency(owner_client, tenant, supplier):
    local, imported = variant(tenant), variant(tenant, product__category__currency="USD")
    document = complete_intake(owner_client, supplier, [(local, 10, "9000"), (imported, 2, "15.50")])
    rows = SupplierLedgerEntry.objects.filter(supplier=supplier, document_id=document["id"]).order_by("currency")
    assert [(row.kind, row.currency, row.amount) for row in rows] == [
        ("intake", "USD", Decimal("31.00")),
        ("intake", "UZS", Decimal("90000.00")),
    ]
    card = owner_client.get(f"{SUPPLIERS}{supplier.pk}/").data
    assert card["balances"] == {"UZS": "90000.00", "USD": "31.00"}

    returned = owner_client.post(
        DOCS,
        {
            "kind": "supplier_return",
            "supplier_id": supplier.pk,
            "lines": [{"product_variant_id": local.pk, "quantity": "4"}],
        },
        format="json",
    )
    assert returned.status_code == 201, returned.data
    assert owner_client.post(f"{DOCS}{returned.data['id']}/complete/", format="json").status_code == 200
    listed = owner_client.get(SUPPLIERS).data
    assert listed[0]["balances"] == {"UZS": "54000.00", "USD": "31.00"}
    assert SupplierLedgerEntry.objects.get(document_id=returned.data["id"]).amount == Decimal("-36000.00")

    # A document without a supplier, or a write-off, owes nobody anything.
    loose = owner_client.post(
        DOCS,
        {"kind": "intake", "lines": [{"product_variant_id": local.pk, "quantity": "1", "cost_price": "100"}]},
        format="json",
    )
    owner_client.post(f"{DOCS}{loose.data['id']}/complete/", format="json")
    assert SupplierLedgerEntry.objects.filter(tenant=tenant).count() == 3


def test_payments_pay_the_named_document_first_then_the_oldest(owner_client, tenant, supplier):
    item = variant(tenant)
    first = complete_intake(owner_client, supplier, [(item, 10, "9000")])
    yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
    second = complete_intake(owner_client, supplier, [(item, 5, "8000")], payment_due_on=yesterday)
    assert second["payment_due_on"] == yesterday
    assert (first["payment_status"], second["payment_status"]) == ("unpaid", "unpaid")
    assert second["payment_overdue"] is True and first["payment_overdue"] is False

    named = pay(owner_client, supplier, "15000", document_id=second["id"], note="NK-5 bo‘yicha")
    assert named.status_code == 201, named.data
    assert named.data["amount"] == "-15000.00"
    assert named.data["document_number"] == second["display_number"]
    assert named.data["balances"] == {"UZS": "115000.00"}
    loose = pay(owner_client, supplier, "100000", method="bank")
    assert loose.status_code == 201, loose.data
    assert loose.data["balances"] == {"UZS": "15000.00"}

    page = {row["id"]: row for row in owner_client.get(DOCS).data["results"]}
    assert (page[first["id"]]["payment_status"], page[first["id"]]["paid_totals"]) == ("paid", {"UZS": "90000.00"})
    assert (page[second["id"]]["payment_status"], page[second["id"]]["paid_totals"]) == (
        "partial",
        {"UZS": "25000.00"},
    )
    assert page[second["id"]]["payment_overdue"] is True
    detail = owner_client.get(f"{DOCS}{second['id']}/").data
    assert detail["payment_status"] == "partial" and detail["paid_totals"] == {"UZS": "25000.00"}

    def ids(payment):
        response = owner_client.get(DOCS, {"payment": payment})
        assert response.status_code == 200, response.data
        return [row["id"] for row in response.data["results"]]

    assert ids("open") == [second["id"]]
    assert ids("overdue") == [second["id"]]
    assert ids("paid") == [first["id"]]
    assert owner_client.get(DOCS, {"payment": "late"}).status_code == 400

    summary = owner_client.get(f"{SUPPLIERS}summary/").data
    assert summary == {
        "owed": {"UZS": "15000.00"},
        "advance": {},
        "suppliers_owed": 1,
        "suppliers_advance": 0,
        "overdue": {"UZS": "15000.00"},
        "overdue_documents": 1,
    }
    owed = owner_client.get(SUPPLIERS, {"balance": "owed", "active": "all"}).data
    assert [row["id"] for row in owed] == [supplier.pk]
    assert owner_client.get(SUPPLIERS, {"balance": "advance"}).data == []

    # Paying more than is owed leaves an advance with the supplier.
    assert pay(owner_client, supplier, "20000").data["balances"] == {"UZS": "-5000.00"}
    assert owner_client.get(SUPPLIERS, {"balance": "advance"}).data[0]["id"] == supplier.pk
    assert owner_client.get(f"{SUPPLIERS}summary/").data["advance"] == {"UZS": "5000.00"}


def test_cash_goes_through_the_open_shift_without_the_supplier_name(owner_client, tenant, supplier):
    item = variant(tenant)
    document = complete_intake(owner_client, supplier, [(item, 2, "10000")])
    CashShift.objects.filter(tenant=tenant, closed_at__isnull=True).delete()  # the fixture's open shift
    refused = pay(owner_client, supplier, "5000", method="cash", document_id=document["id"])
    assert refused.status_code == 400
    assert "smena" in refused.data["method"].lower()
    assert not SupplierLedgerEntry.objects.filter(kind="payment").exists()
    assert not CashExpense.objects.filter(tenant=tenant).exists()

    CashboxService.open_shift(tenant=tenant, user=tenant.owner, opening_cash_uzs=Decimal("50000"))
    paid = pay(owner_client, supplier, "5000", method="cash", document_id=document["id"], note="naqd")
    assert paid.status_code == 201, paid.data
    expense = CashExpense.objects.get(tenant=tenant)
    assert (expense.amount, expense.category) == (Decimal("5000.00"), "Ta’minotchiga to‘lov")
    assert expense.note == f"{document['display_number']} | naqd"
    assert "Baraka" not in expense.note
    assert paid.data["cash_expense"] == expense.pk
    status = CashboxService.get_current_shift_status(tenant, include_entries=False)
    assert status["expected_cash_uzs"] == Decimal("45000.00")

    back = pay(owner_client, supplier, "1000", method="cash", direction="refund")
    assert back.status_code == 201, back.data
    income = CashIncome.objects.get(tenant=tenant)
    assert (income.amount, income.source, income.note) == (Decimal("1000.00"), "Ta’minotchidan qaytgan pul", "")
    assert back.data["amount"] == "1000.00"
    assert back.data["balances"] == {"UZS": "16000.00"}
    log = AuditLog.objects.filter(tenant=tenant, action=AuditAction.SUPPLIER_PAYMENT).order_by("pk").first()
    assert log.changes["amount"] == "5000.00" and log.changes["method"] == "cash"


def test_payment_input_is_checked(owner_client, tenant, supplier):
    item = variant(tenant)
    document = complete_intake(owner_client, supplier, [(item, 1, "1000")])
    other = Supplier.objects.create(tenant=tenant, name="Boshqa")
    draft = owner_client.post(
        DOCS,
        {"kind": "intake", "supplier_id": supplier.pk, "lines": [{"product_variant_id": item.pk, "quantity": "1"}]},
        format="json",
    ).data
    foreign = TenantFactory()
    foreign_supplier = Supplier.objects.create(tenant=foreign, name="Begona")
    foreign_document = WarehouseDocument.objects.create(
        tenant=foreign, kind="intake", number=1, supplier=foreign_supplier, created_by=foreign.owner
    )
    cases = [
        ({"amount": "0"}, "amount"),
        ({"amount": "1.234"}, "amount"),
        ({"amount": "abc"}, "amount"),
        ({"currency": "EUR"}, "currency"),
        ({"method": "crypto"}, "method"),
        ({"direction": "gift"}, "direction"),
        ({"document_id": draft["id"]}, "document_id"),
        ({"document_id": foreign_document.pk}, "document_id"),
        ({"direction": "refund", "document_id": document["id"]}, "document_id"),
    ]
    for extra, field in cases:
        response = pay(owner_client, supplier, extra.pop("amount", "100"), **extra)
        assert response.status_code == 400, (extra, response.data)
        assert field in response.data, (extra, response.data)
    assert pay(owner_client, supplier, "100", document_id=foreign_document.pk).data["document_id"] == [
        "Hujjat topilmadi."
    ]
    wrong_supplier = client_for(tenant.owner).post(
        f"{SUPPLIERS}{other.pk}/payments/",
        {"amount": "100", "currency": "UZS", "method": "card", "document_id": document["id"]},
        format="json",
    )
    assert wrong_supplier.status_code == 400 and "document_id" in wrong_supplier.data
    assert not SupplierLedgerEntry.objects.exclude(kind="intake").exists()
    assert owner_client.post(f"{SUPPLIERS}{foreign_supplier.pk}/payments/", {}, format="json").status_code == 404


def test_payment_is_replay_safe(owner_client, tenant, supplier):
    key = str(uuid.uuid4())
    body = {"amount": "700", "currency": "UZS", "method": "cash", "idempotency_key": key}
    first = owner_client.post(f"{SUPPLIERS}{supplier.pk}/payments/", body, format="json")
    again = owner_client.post(f"{SUPPLIERS}{supplier.pk}/payments/", body, format="json")
    assert first.status_code == again.status_code == 201
    assert first.data["id"] == again.data["id"]
    assert SupplierLedgerEntry.objects.filter(supplier=supplier).count() == 1
    assert CashExpense.objects.filter(tenant=tenant).count() == 1
    changed = owner_client.post(f"{SUPPLIERS}{supplier.pk}/payments/", {**body, "amount": "800"}, format="json")
    assert changed.status_code == 409
    capabilities = owner_client.get("/api/v1/inventory/operations/capabilities/").data
    assert {"supplier.payment", "supplier.correction"} <= set(capabilities["operations"])


def test_money_needs_its_permissions(tenant, supplier):
    item = variant(tenant)
    complete_intake(client_for(tenant.owner), supplier, [(item, 1, "5000")])
    viewer = client_for(staff_with(tenant, "inventory.view_supplier", "inventory.view_stock"))
    card = viewer.get(f"{SUPPLIERS}{supplier.pk}/").data
    assert "balances" not in card
    assert "balances" not in viewer.get(SUPPLIERS).data[0]
    assert viewer.get(f"{SUPPLIERS}{supplier.pk}/ledger/").status_code == 403
    assert viewer.get(f"{SUPPLIERS}{supplier.pk}/ledger/export/").status_code == 403
    assert viewer.get(f"{SUPPLIERS}summary/").status_code == 403
    assert viewer.get(SUPPLIERS, {"balance": "owed"}).status_code == 403
    row = viewer.get(DOCS).data["results"][0]
    assert row["payment_status"] == "unpaid" and "paid_totals" not in row

    clerk = client_for(staff_with(tenant, "inventory.view_stock"))
    row = clerk.get(DOCS).data["results"][0]
    assert "payment_status" not in row and "payment_overdue" not in row
    assert clerk.get(DOCS, {"payment": "open"}).status_code == 403

    no_pay = client_for(staff_with(tenant, "inventory.view_supplier", "catalog.view_cost_price"))
    assert pay(no_pay, supplier, "100").status_code == 403
    blind = client_for(staff_with(tenant, "inventory.view_supplier", "inventory.pay_supplier"))
    assert pay(blind, supplier, "100").status_code == 403
    payer = client_for(
        staff_with(tenant, "inventory.view_supplier", "inventory.pay_supplier", "catalog.view_cost_price")
    )
    assert pay(payer, supplier, "100").status_code == 201
    assert pay(payer, supplier, "100", method="cash").status_code == 403
    assert pay(payer, supplier, "100", method="cash", direction="refund").status_code == 403
    cashier = client_for(
        staff_with(
            tenant,
            "inventory.view_supplier",
            "inventory.pay_supplier",
            "catalog.view_cost_price",
            "cashbox.record_expense",
        )
    )
    assert pay(cashier, supplier, "100", method="cash").status_code == 201
    assert pay(cashier, supplier, "100", method="cash", direction="refund").status_code == 403

    manager = client_for(
        staff_with(tenant, "inventory.view_supplier", "inventory.manage_suppliers", "catalog.view_cost_price")
    )
    correction = {"kind": "correction", "amount": "-100", "currency": "UZS", "note": "Akt bo‘yicha"}
    assert manager.post(f"{SUPPLIERS}{supplier.pk}/corrections/", correction, format="json").status_code == 403
    assert (
        client_for(tenant.owner).post(f"{SUPPLIERS}{supplier.pk}/corrections/", correction, format="json").status_code
        == 201
    )


def test_statement_has_opening_running_and_closing_balances(owner_client, tenant, supplier):
    today = timezone.localdate()
    opening = owner_client.post(
        f"{SUPPLIERS}{supplier.pk}/corrections/",
        {
            "kind": "opening",
            "amount": "50000",
            "currency": "UZS",
            "note": "Eski daftar bo‘yicha qarz",
            "occurred_on": (today - timedelta(days=30)).isoformat(),
        },
        format="json",
    )
    assert opening.status_code == 201, opening.data
    assert opening.data["kind_label"] == "Boshlang‘ich qoldiq"
    item = variant(tenant)
    document = complete_intake(owner_client, supplier, [(item, 3, "1000")])
    assert pay(owner_client, supplier, "20000", method="bank").status_code == 201

    url = f"{SUPPLIERS}{supplier.pk}/ledger/"
    statement = owner_client.get(url, {"date_from": today.isoformat(), "date_to": today.isoformat()}).data
    assert statement["opening"] == {"UZS": "50000.00"}
    assert [(row["kind"], row["amount"], row["balance_after"]) for row in statement["rows"]] == [
        ("intake", "3000.00", "53000.00"),
        ("payment", "-20000.00", "33000.00"),
    ]
    assert statement["rows"][0]["document_number"] == document["display_number"]
    assert statement["increase"] == {"UZS": "3000.00"} and statement["decrease"] == {"UZS": "20000.00"}
    assert statement["closing"] == {"UZS": "33000.00"}
    assert statement["supplier"]["balances"] == {"UZS": "33000.00"}
    whole = owner_client.get(url).data
    assert whole["opening"] == {} and len(whole["rows"]) == 3
    assert owner_client.get(url, {"date_from": "2026-12-05", "date_to": "2026-12-01"}).status_code == 400
    assert owner_client.get(url, {"date_from": "05.12.2026"}).status_code == 400

    export = owner_client.get(f"{url}export/", {"date_from": today.isoformat()})
    assert export.status_code == 200
    book = load_workbook(io.BytesIO(export.content))
    sheet = book["Akt-sverka"]
    assert sheet["A1"].value == f"Akt-sverka: {supplier.name}"
    assert sheet["A2"].value.endswith(f"Davr: {today:%d.%m.%Y} – bugungacha")
    header, values = table(sheet)
    assert header[:7] == ("Sana", "Amal", "Hujjat", "Valyuta", "Qarz oshdi", "Qarz kamaydi", "Qoldiq")
    assert values[0][1] == "Davr boshidagi qoldiq" and values[0][6] == 50000
    assert values[1][1] == "Kirim hujjati" and values[1][4] == 3000 and values[1][6] == 53000
    assert values[2][5] == 20000 and values[-1][1] == "Davr oxiridagi qoldiq" and values[-1][6] == 33000
    assert footer(sheet)["Davr aylanmasi · UZS"][4:6] == (3000, 20000)
    summary = dict(book["Hisobot"].values)
    assert summary["Davr boshida · UZS"] == 50000 and summary["Davr oxirida · UZS"] == 33000


def test_corrections_need_a_reason_and_a_past_date(owner_client, tenant, supplier):
    url = f"{SUPPLIERS}{supplier.pk}/corrections/"
    base = {"kind": "correction", "amount": "-2500", "currency": "UZS", "note": "Akt-sverka farqi"}
    tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()
    for extra, field in [
        ({"note": "ok"}, "note"),
        ({"note": ""}, "note"),
        ({"amount": "0"}, "amount"),
        ({"kind": "payment"}, "kind"),
        ({"occurred_on": tomorrow}, "occurred_on"),
    ]:
        response = owner_client.post(url, {**base, **extra}, format="json")
        assert response.status_code == 400, (extra, response.data)
        assert field in response.data, (extra, response.data)
    done = owner_client.post(url, base, format="json")
    assert done.status_code == 201, done.data
    assert done.data["balances"] == {"UZS": "-2500.00"}
    log = AuditLog.objects.get(tenant=tenant, action=AuditAction.SUPPLIER_BALANCE_CORRECTION)
    assert log.changes["note"] == "Akt-sverka farqi" and log.changes["amount"] == "-2500.00"


def test_due_date_only_on_intakes_and_cents_round_the_same_everywhere(owner_client, tenant, supplier):
    item = variant(tenant)
    refused = owner_client.post(
        DOCS,
        {
            "kind": "write_off",
            "payment_due_on": "2026-12-31",
            "lines": [{"product_variant_id": item.pk, "quantity": "1"}],
        },
        format="json",
    )
    assert refused.status_code == 400

    # 1.005 kg × 1.00 is half a tiyin: the list, the document and the balance all say 1.01.
    weighed = variant(tenant, unit="kg")
    document = complete_intake(owner_client, supplier, [(weighed, "1.005", "1.00")])
    assert document["cost_totals"] == {"UZS": "1.01"}
    assert document["lines"][0]["cost_total"] == "1.01"
    listed = next(row for row in owner_client.get(DOCS).data["results"] if row["id"] == document["id"])
    assert listed["cost_totals"] == {"UZS": "1.01"}
    assert SupplierLedgerEntry.objects.get(document_id=document["id"]).amount == Decimal("1.01")
