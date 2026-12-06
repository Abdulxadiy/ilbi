import io
from datetime import timedelta

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.core.spreadsheets import XLSX_MIME
from apps.inventory.models import Supplier, WarehouseDocument
from apps.inventory.tests.test_supplier_ledger import client_for, complete_intake, pay, staff_with, variant
from tests.excel import footer, table

pytestmark = pytest.mark.django_db
DOCS = "/api/v1/inventory/documents/"
EXPORT = "/api/v1/inventory/documents/export/"


@pytest.fixture
def owner_client(tenant):
    owner = tenant.owner
    owner.first_name, owner.last_name = "Jasur", "Rahimov"
    owner.save(update_fields=["first_name", "last_name"])
    return client_for(owner)


def book(response):
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    return load_workbook(io.BytesIO(response.content))


def test_document_list_file_follows_the_list_with_payments_and_totals(owner_client, tenant):
    supplier = Supplier.objects.create(tenant=tenant, name="Baraka Savdo")
    local, imported = variant(tenant), variant(tenant, product__category__currency="USD")
    yesterday = (timezone.localdate() - timedelta(days=1)).isoformat()
    complete_intake(owner_client, supplier, [(local, 10, "9000"), (imported, 2, "15.50")],
                    invoice_number="NK-1", note="Dekabr partiyasi")
    second = complete_intake(owner_client, supplier, [(local, 5, "8000")], payment_due_on=yesterday)
    assert pay(owner_client, supplier, "15000", document_id=second["id"]).status_code == 201
    draft = owner_client.post(DOCS, {"kind": "write_off", "lines": [{"product_variant_id": local.pk, "quantity": "1"}]},
                              format="json")
    assert draft.status_code == 201, draft.data

    response = owner_client.get(EXPORT)
    assert "ilbi-ombor-hujjatlari.xlsx" in response["Content-Disposition"]
    workbook = book(response)
    sheet = workbook.active
    assert sheet["A1"].value == "Ombor hujjatlari"
    header, rows = table(sheet)
    lines = [dict(zip(header, row, strict=True)) for row in rows]
    assert [(line["Raqam"], line["Valyuta"]) for line in lines] == [
        ("HC-00001", None), ("KR-00002", "UZS"), ("KR-00001", "USD"), ("KR-00001", "UZS"),
    ]
    write_off, late, dollars, som = lines
    assert (write_off["Turi"], write_off["Holat"], write_off["Summa"], write_off["To‘lov holati"]) == (
        "Hisobdan chiqarish", "Qoralama", None, None)
    assert (late["Ta’minotchi"], late["Summa"], late["To‘langan"], late["Qoldiq"], late["To‘lov holati"]) == (
        "Baraka Savdo", 40000, 15000, 25000, "Muddati o‘tgan")
    assert (dollars["Summa"], dollars["To‘langan"], dollars["Qoldiq"], dollars["Faktura"]) == (31, 0, 31, "NK-1")
    assert (som["Summa"], som["Qatorlar"], som["Tuzdi"], som["Izoh"]) == (90000, 2, "Jasur Rahimov", "Dekabr partiyasi")
    totals = footer(sheet)
    assert totals["Jami · UZS"][header.index("Qoldiq")] == 115000
    assert totals["Jami · UZS"][header.index("Summa")] is None  # Different kinds are not added up.
    summary = dict(workbook["Hisobot"].values)
    assert summary["Kirim · UZS"] == 130000 and summary["Kirim · USD"] == 31
    assert summary["Kirim"] == 2 and summary["Hisobdan chiqarish"] == 1
    assert summary["Hujjatlar soni"] == 3

    sheet = book(owner_client.get(EXPORT, {"kind": "intake", "payment": "overdue", "search": "Baraka"})).active
    assert sheet["A2"].value == f"{tenant.name} · Qidiruv: Baraka · Hujjat turi: Kirim · To‘lov holati: Muddati o‘tgan"
    header, rows = table(sheet)
    assert [row[0] for row in rows] == ["KR-00002"]
    assert footer(sheet)["Jami · UZS"][header.index("Summa")] == 40000  # One kind: its sum is shown.

    today = timezone.localdate().isoformat()
    assert len(table(book(owner_client.get(EXPORT, {"date_from": today, "date_to": today})).active)[1]) == 4
    assert owner_client.get(EXPORT, {"date_from": today, "date_to": yesterday}).status_code == 400
    assert owner_client.get(DOCS, {"date_from": today, "date_to": yesterday}).status_code == 400
    assert owner_client.post(EXPORT, {}, format="json").status_code == 405
    assert WarehouseDocument.objects.filter(tenant=tenant).count() == 3


def test_document_list_file_is_for_the_owner_only(tenant):
    clerk = client_for(staff_with(tenant, "inventory.view_stock", "inventory.view_supplier", "catalog.view_cost_price"))
    assert clerk.get(EXPORT, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403
    assert clerk.get(DOCS, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 200
