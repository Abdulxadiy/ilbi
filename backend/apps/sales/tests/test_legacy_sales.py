"""Eski savdolar: receipts from the shop's previous till program kept as a read-only archive."""

import io

import pytest
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.core.models import AuditLog
from apps.core.spreadsheets import XLSX_MIME
from apps.inventory.models import StockMovement
from apps.permissions.models import Permission
from apps.sales.models import DebtPayment, LegacySale, Sale
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

LIST = "/api/v1/sales/legacy-sales/"
IMPORT = "/api/v1/sales/legacy-sales/import/"
EXPORT = "/api/v1/sales/legacy-sales/export/"


def receipt(source_id, sold_at, *, total="45000", currency="UZS", returned="0", customer="", items=None):
    return {
        "source_id": source_id,
        "number": f"N{source_id}",
        "sold_at": sold_at,
        "cashier": "Akosh",
        "customer": customer,
        "cashbox": "Islom",
        "shift": "10-09-164",
        "currency": currency,
        "total": total,
        "discount": "0",
        "returned_amount": returned,
        "items": items if items is not None else [
            {"name": "Kabel TPC", "barcode": "990400", "unit": "dona", "quantity": 5, "price": 9000,
             "discount": 0, "total": 45000, "currency": currency, "returned_quantity": 0},
        ],
        "payments": [{"type": "Naqd", "amount_in": total, "amount_out": 0, "purpose": "Sotuv"}],
    }


@pytest.fixture
def client(owner, tenant):
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def staff_with(tenant, *codes):
    user = StaffFactory(first_name="Kassir", last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename,
                                                         defaults={"name": codename})
        employee.permissions.add(permission)
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def test_import_saves_receipts_once_and_touches_nothing_else(client, tenant):
    receipts = [
        receipt("17124223", "2026-12-06T13:34:19", customer="Xurshid aka"),
        receipt("10279795", "2026-04-29T17:32:36", total="20.50", currency="USD", returned="5"),
    ]
    response = client.post(IMPORT, {"receipts": receipts}, format="json")

    assert response.status_code == 201, response.data
    assert response.data == {"added": 2, "skipped": 0, "total": 2}
    sale = LegacySale.objects.get(tenant=tenant, source_id="17124223")
    assert sale.items[0]["name"] == "Kabel TPC" and sale.items[0]["quantity"] == "5"
    assert "xurshid aka" in sale.search_text and "990400" in sale.search_text
    # History only: no ILBI sale, stock movement or debt is made.
    assert not Sale.objects.filter(tenant=tenant).exists()
    assert not StockMovement.objects.filter(tenant=tenant).exists()
    assert not DebtPayment.objects.filter(tenant=tenant).exists()
    assert AuditLog.objects.filter(tenant=tenant, action="legacy_sale_import").count() == 1

    again = client.post(IMPORT, {"receipts": receipts + [receipt("3", "2026-01-02T10:00:00")]}, format="json")
    assert again.status_code == 201, again.data
    assert again.data == {"added": 1, "skipped": 2, "total": 3}


def test_a_bad_receipt_saves_nothing(client, tenant):
    response = client.post(IMPORT, {"receipts": [
        receipt("1", "2026-12-06T13:34:19"),
        receipt("2", "kecha"),
    ]}, format="json")

    assert response.status_code == 400
    assert "2-chek" in str(response.data)
    assert not LegacySale.objects.exists()

    duplicated = client.post(IMPORT, {"receipts": [receipt("1", "2026-12-06T13:34:19")] * 2}, format="json")
    assert duplicated.status_code == 400
    assert not LegacySale.objects.exists()


@pytest.mark.parametrize("sold_at", ["2026-13-01T10:00:00", "0001-01-01T00:00:00", "9999-12-31T23:59:59", "kecha", None])
def test_an_impossible_sale_day_is_refused(client, tenant, sold_at):
    response = client.post(IMPORT, {"receipts": [{**receipt("1", "2026-05-01T10:00:00"), "sold_at": sold_at}]}, format="json")
    assert response.status_code == 400
    assert response.data["detail"].startswith("1-chek: ")
    assert not LegacySale.objects.exists()


def test_nul_characters_of_a_broken_export_are_dropped(client, tenant):
    broken = {**receipt("a\x001", "2026-05-01T10:00:00"), "items": [{"name": "Non\x00", "quantity": "1", "total": "5000"}]}
    assert client.post(IMPORT, {"receipts": [broken]}, format="json").status_code == 201
    saved = LegacySale.objects.get()
    assert (saved.source_id, saved.items[0]["name"]) == ("a1", "Non")


def test_list_filters_search_dates_and_totals(client, tenant):
    client.post(IMPORT, {"receipts": [
        receipt("1", "2026-11-03T12:00:00", total="100000", customer="Dilnoza"),
        receipt("2", "2026-11-20T12:00:00", total="50000", returned="50000"),
        receipt("3", "2026-11-21T12:00:00", total="7", currency="USD",
                items=[{"name": "Samsung A18", "barcode": "354914", "quantity": 1, "price": 7, "total": 7}]),
        receipt("4", "2026-12-01T12:00:00", total="1"),
    ]}, format="json")
    other = TenantFactory()
    LegacySale.objects.create(tenant=other, source_id="9", sold_at="2026-11-10T12:00:00+05:00", total=5)

    november = client.get(LIST, {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    assert november.status_code == 200, november.data
    assert november.data["count"] == 3
    totals = {row["currency"]: row for row in november.data["summary"]["totals"]}
    assert totals["UZS"]["total"] == "150000.00" and totals["UZS"]["returned"] == "50000.00"
    assert totals["USD"]["count"] == 1

    assert client.get(LIST, {"search": "samsung"}).data["count"] == 1
    assert client.get(LIST, {"search": "dilnoza"}).data["count"] == 1
    assert client.get(LIST, {"returned": "true"}).data["count"] == 1

    detail = client.get(f"{LIST}{november.data['results'][0]['id']}/")
    assert detail.status_code == 200
    assert detail.data["payments"][0]["type"] == "Naqd"
    stranger = LegacySale.objects.get(tenant=other)
    assert client.get(f"{LIST}{stranger.pk}/").status_code == 404


def test_a_customer_card_lists_only_that_customers_receipts(client, tenant):
    client.post(IMPORT, {"receipts": [
        receipt("1", "2026-11-03T12:00:00", customer="Nosirjon "),
        receipt("2", "2026-11-04T12:00:00", customer="NOSIRJON"),
        receipt("3", "2026-11-05T12:00:00", customer="Nosirjon aka 17"),
        receipt("4", "2026-11-06T12:00:00"),
    ]}, format="json")

    mine = client.get(LIST, {"customer": " nosirjon"})
    assert mine.status_code == 200, mine.data
    assert sorted(row["number"] for row in mine.data["results"]) == ["N1", "N2"]
    assert mine.data["summary"]["count"] == 2
    assert client.get(LIST, {"customer": ""}).data["count"] == 4


def test_export_has_one_row_per_line(client, tenant):
    client.post(IMPORT, {"receipts": [receipt("1", "2026-11-03T12:00:00", customer="Dilnoza")]}, format="json")

    response = client.get(EXPORT)

    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    sheet = load_workbook(io.BytesIO(response.content)).active
    values = [cell for row in sheet.iter_rows(values_only=True) for cell in row if cell is not None]
    assert "Kabel TPC" in values and "Dilnoza" in values


def test_staff_read_the_archive_but_only_the_owner_adds_to_it(tenant, client):
    client.post(IMPORT, {"receipts": [receipt("1", "2026-11-03T12:00:00")]}, format="json")
    cashier = staff_with(tenant, "sales.view_sale")

    assert cashier.get(LIST).status_code == 200
    assert cashier.post(IMPORT, {"receipts": [receipt("2", "2026-11-03T12:00:00")]}, format="json").status_code == 403
    assert cashier.get(EXPORT).status_code == 403
    assert staff_with(tenant).get(LIST).status_code == 403
    assert LegacySale.objects.filter(tenant=tenant).count() == 1
