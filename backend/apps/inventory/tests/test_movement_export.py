import io
from datetime import datetime, time, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.core.spreadsheets import XLSX_MIME
from apps.inventory.models import StockMovement
from apps.inventory.services.stock_service import StockService
from apps.permissions.models import Permission
from tests.excel import footer, table
from tests.factories import (
    CategoryFactory,
    EmployeeFactory,
    ProductFactory,
    ProductVariantFactory,
    SaleFactory,
    StaffFactory,
)

pytestmark = pytest.mark.django_db
LIST = "/api/v1/inventory/movements/"
EXPORT = "/api/v1/inventory/movements/export/"


@pytest.fixture
def client(owner, tenant):
    owner.first_name, owner.last_name = "Jasur", "Rahimov"
    owner.save(update_fields=["first_name", "last_name"])
    client = APIClient()
    client.force_authenticate(owner)
    return client


def on(day, hour=12):
    return timezone.make_aware(datetime.combine(day, time(hour)))


@pytest.fixture
def week(tenant, owner):
    """Milk in on day 0, sold on day 2, spoiled on day 5; a USD charger in on day 2 (days before today)."""
    today = timezone.localdate()
    milk = ProductVariantFactory(tenant=tenant, name="1 l", unit="litr", product=ProductFactory(
        tenant=tenant, name="Sut", category=CategoryFactory(tenant=tenant, currency="UZS")))
    charger = ProductVariantFactory(tenant=tenant, name="Type-C", product=ProductFactory(
        tenant=tenant, name="Quvvatlagich", category=CategoryFactory(tenant=tenant, currency="USD")))
    sale = SaleFactory(tenant=tenant, sold_by=owner, receipt_number="CHK-00042")
    made = [
        (StockService.intake(tenant=tenant, product_variant=milk, quantity=Decimal("40"), cost_price=Decimal("9000"),
                             created_by=owner, supplier="Namuna ta’minotchi", note="Ertalabki yuk"), 6),
        (StockService.intake(tenant=tenant, product_variant=charger, quantity=Decimal("5"), cost_price=Decimal("2.50"),
                             created_by=owner), 4),
        (StockMovement.objects.create(tenant=tenant, product_variant=milk, created_by=owner, type="sotuv", direction="out",
                                      quantity=Decimal("3"), sale=sale), 4),
        (StockService.write_off(tenant=tenant, product_variant=milk, quantity=Decimal("1.5"), created_by=owner,
                                note="Muddati o‘tdi"), 1),
    ]
    for movement, days_ago in made:
        StockMovement.objects.filter(pk=movement.pk).update(created_at=on(today - timedelta(days=days_ago)))
    return today, milk


def test_movement_list_takes_any_from_to_days(client, week):
    today, _ = week
    rows = client.get(LIST, {"date_from": (today - timedelta(days=5)).isoformat(), "date_to": (today - timedelta(days=2)).isoformat()}).data
    assert sorted(row["type"] for row in rows) == ["kirim", "sotuv"]
    assert len(client.get(LIST, {"date_from": (today - timedelta(days=6)).isoformat()}).data) == 4
    assert len(client.get(LIST, {"date_to": (today - timedelta(days=6)).isoformat()}).data) == 1
    assert len(client.get(LIST, {"date": "week"}).data) == 4  # The old presets still work.
    assert client.get(LIST, {"date_from": today.isoformat(), "date_to": (today - timedelta(days=1)).isoformat()}).status_code == 400
    assert "date_from" in client.get(LIST, {"date_from": "kecha"}).data


def test_movement_file_follows_the_list_with_names_and_totals(client, tenant, week):
    today, milk = week
    first, last = (today - timedelta(days=6)).isoformat(), (today - timedelta(days=1)).isoformat()
    response = client.get(EXPORT, {"date_from": first, "date_to": last})
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    assert "ilbi-ombor-harakatlari.xlsx" in response["Content-Disposition"]
    book = load_workbook(io.BytesIO(response.content))
    sheet = book.active
    assert sheet["A1"].value == "Ombor harakatlari"
    header, rows = table(sheet)
    assert header[:8] == ("Vaqt (Toshkent)", "Harakat", "Tovar", "Variant", "SKU", "Birlik", "Kirdi", "Chiqdi")
    lines = [dict(zip(header, row, strict=True)) for row in rows]
    assert [line["Harakat"] for line in lines] == ["Hisobdan chiqarildi (isrof)", "Sotuv", "Kirim", "Kirim"]
    spoiled, sold, charger, milk_in = lines
    assert (spoiled["Tovar"], spoiled["Birlik"], spoiled["Kirdi"], spoiled["Chiqdi"], spoiled["Izoh"]) == ("Sut", "litr", None, 1.5, "Muddati o‘tdi")
    assert (sold["Chek"], sold["Chiqdi"], sold["Asl narx"]) == ("CHK-00042", 3, None)
    assert (milk_in["Kirdi"], milk_in["Asl narx"], milk_in["Kirim summasi"], milk_in["Valyuta"]) == (40, 9000, 360000, "UZS")
    assert (milk_in["Ta’minotchi"], milk_in["Xodim"]) == ("Namuna ta’minotchi", "Jasur Rahimov")
    assert (charger["Kirim summasi"], charger["Valyuta"]) == (12.5, "USD")
    totals = footer(sheet)
    assert totals["Jami · UZS"][header.index("Kirim summasi")] == 360000
    assert totals["Jami · USD"][header.index("Kirim summasi")] == 12.5
    assert totals["Jami miqdor · litr"][header.index("Chiqdi")] == 4.5
    summary = dict(book["Hisobot"].values)
    assert summary["Kirim"] == 2 and summary["Sotuv"] == 1

    sheet = load_workbook(io.BytesIO(client.get(EXPORT, {"product_variant_id": milk.pk, "type": "kirim"}).content)).active
    assert sheet["A2"].value == f"{tenant.name} · Tovar: Sut (1 l) · Harakat turi: Kirim"
    assert len(table(sheet)[1]) == 1


def test_movement_file_refuses_bad_filters_and_non_owners(client, tenant, week):
    assert client.get(EXPORT, {"type": "nimadir"}).status_code == 400
    assert client.get(EXPORT, {"date_from": "2026-12-05", "date_to": "2026-12-01"}).status_code == 400
    staff = StaffFactory()
    EmployeeFactory(user=staff, tenant=tenant).permissions.add(Permission.objects.get(category="inventory", codename="view_stock"))
    other = APIClient()
    other.force_authenticate(staff)
    assert other.get(EXPORT, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403
    assert other.get(LIST, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 200
