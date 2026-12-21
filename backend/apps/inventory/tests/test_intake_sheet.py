"""«Tovar qabul qilish» (v2.2.1): the receiving sheet's Excel template and file import."""

import io
import json
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import Workbook, load_workbook
from rest_framework.test import APIClient

from apps.catalog.models import VariantBarcode
from apps.inventory.models import Stock, WarehouseDocument
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

TEMPLATE = "/api/v1/inventory/documents/intake-template/"
IMPORT = "/api/v1/inventory/documents/intake-import/"
INTAKE = "inventory.add_stock_intake"
COST = "catalog.view_cost_price"
PRICES = "catalog.change_product"
WHOLESALE2 = "catalog.view_wholesale2"


def staff_client(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def owner_client(tenant):
    client = APIClient()
    client.force_authenticate(user=tenant.owner)
    return client


def headers_of(response):
    assert response.status_code == 200, response.content[:300]
    sheet = load_workbook(io.BytesIO(response.content)).active
    return [cell.value for cell in next(sheet.iter_rows(min_row=1, max_row=1))]


def xlsx(rows):
    workbook = Workbook()
    sheet = workbook.active
    for row in rows:
        sheet.append(row)
    output = io.BytesIO()
    workbook.save(output)
    return SimpleUploadedFile(
        "qabul.xlsx", output.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )


def send(client, rows):
    return client.post(IMPORT, {"file": xlsx(rows)}, format="multipart")


def test_owner_template_has_every_price(tenant):
    assert headers_of(owner_client(tenant).get(TEMPLATE)) == [
        "Shtrix-kod", "SKU", "Mahsulot (ixtiyoriy)", "Soni", "Asl narx", "Ulgurji 2", "Ulgurji 1", "Sotuv narxi",
        "Partiya kodi", "Yaroqlilik muddati", "Izoh",
    ]


def test_template_leaves_out_what_the_person_may_not_use(tenant):
    priced = staff_client(tenant, INTAKE, COST, PRICES)
    assert headers_of(priced.get(TEMPLATE)) == [
        "Shtrix-kod", "SKU", "Mahsulot (ixtiyoriy)", "Soni", "Asl narx", "Ulgurji 1", "Sotuv narxi",
        "Partiya kodi", "Yaroqlilik muddati", "Izoh",
    ]
    plain = staff_client(tenant, INTAKE)
    assert headers_of(plain.get(TEMPLATE)) == [
        "Shtrix-kod", "SKU", "Mahsulot (ixtiyoriy)", "Soni", "Partiya kodi", "Yaroqlilik muddati", "Izoh",
    ]
    # Ulgurji 2 is a price: seeing it without the right to set prices adds no column.
    assert "Ulgurji 2" not in headers_of(staff_client(tenant, INTAKE, WHOLESALE2).get(TEMPLATE))


def test_sheet_needs_the_intake_right(tenant):
    client = staff_client(tenant, COST, PRICES, WHOLESALE2)
    assert client.get(TEMPLATE).status_code == 403
    assert send(client, [["Shtrix-kod", "Soni"], ["1", "1"]]).status_code == 403


def test_import_matches_barcode_extra_barcode_and_sku(tenant):
    first = ProductVariantFactory(tenant=tenant, barcode="4780000000011")
    second = ProductVariantFactory(tenant=tenant)
    third = ProductVariantFactory(tenant=tenant, unit="kg")
    VariantBarcode.objects.create(tenant=tenant, product_variant=second, barcode="2000000000022")
    Stock.objects.update_or_create(
        tenant=tenant, product_variant=first, defaults={"quantity": Decimal("5"), "last_cost_price": Decimal("7000")}
    )
    response = send(owner_client(tenant), [
        ["Shtrix-kod", "SKU", "Soni", "Asl narx", "Ulgurji 2", "Ulgurji 1", "Sotuv narxi", "Yaroqlilik muddati", "Izoh"],
        ["4780000000011", "", 10, 8000, 9000, 14000, 25000, "2027-06-30", "Birinchi"],
        ["2000000000022", "", "3", "9500", "", "", "", "", ""],
        ["", third.sku, "1,5", "", "", "", "", "31.12.2027", ""],
    ])
    assert response.status_code == 200, response.data
    lines = response.data["lines"]
    assert [line["variant"]["id"] for line in lines] == [first.pk, second.pk, third.pk]
    assert lines[0]["quantity"] == "10"
    assert lines[0]["cost_price"] == "8000"
    assert lines[0]["price_min"] == "9000"
    assert lines[0]["price_partner"] == "14000"
    assert lines[0]["price_recommended"] == "25000"
    assert lines[0]["expires_on"] == "2027-06-30"
    assert lines[0]["note"] == "Birinchi"
    assert lines[0]["variant"]["last_cost_price"] == "7000.00"
    assert lines[0]["variant"]["price_min"] == "10000.00"
    assert lines[1] == {"row": 3, "variant": lines[1]["variant"], "quantity": "3", "cost_price": "9500"}
    assert lines[2]["quantity"] == "1.5"
    assert lines[2]["expires_on"] == "2027-12-31"
    # Reading a file writes nothing.
    assert not WarehouseDocument.objects.filter(tenant=tenant).exists()


def test_staff_without_wholesale2_never_sees_it(tenant):
    variant = ProductVariantFactory(tenant=tenant, barcode="4780000000035", price_min=Decimal("9100"))
    client = staff_client(tenant, INTAKE, COST, PRICES)
    response = send(client, [
        ["Shtrix-kod", "Soni", "Asl narx", "Ulgurji 2", "Ulgurji 1", "Sotuv narxi"],
        ["4780000000035", 2, 8000, 1, 14000, 25000],
    ])
    assert response.status_code == 200, response.data
    line = response.data["lines"][0]
    assert line["variant"]["id"] == variant.pk
    assert "price_min" not in line
    assert "price_min" not in line["variant"]
    assert line["price_partner"] == "14000"
    text = json.dumps(response.data)
    assert "price_min" not in text and "9100" not in text


def test_staff_without_cost_right_sends_and_gets_no_cost(tenant):
    variant = ProductVariantFactory(tenant=tenant, barcode="4780000000042")
    Stock.objects.update_or_create(
        tenant=tenant, product_variant=variant, defaults={"quantity": Decimal("1"), "last_cost_price": Decimal("6100")}
    )
    response = send(staff_client(tenant, INTAKE), [
        ["Shtrix-kod", "Soni", "Asl narx", "Sotuv narxi"],
        ["4780000000042", 4, 8000, 25000],
    ])
    assert response.status_code == 200, response.data
    line = response.data["lines"][0]
    assert line == {"row": 2, "variant": line["variant"], "quantity": "4"}
    assert "last_cost_price" not in line["variant"]
    assert "6100" not in json.dumps(response.data)


def test_a_bad_row_refuses_the_whole_file(tenant):
    ProductVariantFactory(tenant=tenant, barcode="4780000000059", unit="dona")
    response = send(owner_client(tenant), [
        ["Shtrix-kod", "Soni", "Asl narx", "Yaroqlilik muddati"],
        ["4780000000059", 2, 8000, ""],
        ["9999999999999", 1, 100, ""],
        ["4780000000059", "", 100, ""],
        ["4780000000059", 1, "abc", ""],
        ["4780000000059", 1, 100, "ertaga"],
        ["", 1, 100, ""],
    ])
    assert response.status_code == 400
    assert response.data["detail"] == "Faylda 5 ta xato bor. Hech narsa qo‘shilmadi."
    assert sorted(row["row"] for row in response.data["rows"]) == [3, 4, 5, 6, 7]


def test_file_without_needed_columns_is_explained(tenant):
    client = owner_client(tenant)
    assert send(client, [["Shtrix-kod", "Asl narx"], ["1", "2"]]).data["detail"].startswith("Faylda “Soni” ustuni yo‘q")
    assert send(client, [["Nomi", "Soni"], ["Non", "2"]]).data["detail"] == "Faylda “Shtrix-kod” yoki “SKU” ustuni bo‘lishi kerak."
