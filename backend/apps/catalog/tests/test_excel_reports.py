import io
from datetime import datetime, timedelta
from datetime import timezone as dt_timezone
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.catalog.services.import_service import TEMPLATE_HEADERS
from apps.core.spreadsheets import INTEGER_FORMAT, MONEY_FORMAT, QUANTITY_FORMAT, XLSX_MIME, excel_response
from apps.inventory.models import Stock
from apps.permissions.models import Permission
from apps.sales.models import Sale
from tests.excel import footer, table
from tests.factories import (
    CategoryFactory,
    CounterpartyFactory,
    EmployeeFactory,
    PlatformAdminFactory,
    ProductFactory,
    ProductVariantFactory,
    SaleFactory,
    SaleItemFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db


@pytest.fixture
def client(owner, tenant):
    client = APIClient()
    client.force_authenticate(owner)
    return client


def workbook(response):
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    assert response["Cache-Control"] == "private, no-store"
    return load_workbook(io.BytesIO(response.content))


@pytest.fixture
def inventory(tenant):
    records = []
    for currency, unit, quantity, price, cost in [
        ("UZS", "dona", "3", "1000.25", "700.50"),
        ("USD", "kg", "1.125", "12.40", "8.80"),
        ("UZS", "dona", "2", "500", None),
    ]:
        category = CategoryFactory(tenant=tenant, currency=currency)
        # Fixed names: the export sorts by name, and factory numbers ("Product 99", "Product 100")
        # sort differently depending on how many tests ran before this one.
        product = ProductFactory(tenant=tenant, category=category, name=f"Mahsulot {len(records) + 1}")
        variant = ProductVariantFactory(
            tenant=tenant,
            product=product,
            unit=unit,
            barcode=f"001234{len(records)}",
            price_recommended=Decimal(price),
        )
        records.append(
            Stock.objects.create(
                tenant=tenant,
                product_variant=variant,
                quantity=Decimal(quantity),
                last_cost_price=Decimal(cost) if cost else None,
            )
        )
    return records


def test_stock_report_formats_identifiers_numbers_and_print_layout(client, inventory, tenant):
    tenant.name = '=HYPERLINK("untrusted")'
    tenant.save(update_fields=["name"])
    book = workbook(client.get("/api/v1/inventory/stock/export/", {"scope": "all"}))
    sheet = book["Ombor"]
    assert book.active == sheet
    # A title block (report, shop and scope, time) sits over the table; the header is row 5.
    assert sheet["A1"].value == "Ombor qoldig‘i" and sheet["A1"].font.bold and sheet["A1"].font.size == 16
    assert sheet["A2"].value == f"{tenant.name} · Butun ombor" and sheet["A2"].data_type == "s"
    assert sheet["A3"].value.startswith("Tayyorlandi: ") and "(Toshkent vaqti)" in sheet["A3"].value
    assert sheet.freeze_panes == "B6"
    assert sheet.auto_filter.ref == f"A5:R{len(inventory) + 5}"
    assert not sheet.sheet_view.showGridLines
    assert sheet["A5"].value == "Mahsulot"
    assert sheet["A5"].font.bold and sheet["A5"].font.color.rgb == "00FFFFFF"
    assert sheet["A5"].fill.fgColor.rgb == "0017324D"
    assert sheet["A7"].fill.fgColor.rgb == "00F0F5FA"
    assert sheet["D6"].data_type == "s" and sheet["D6"].number_format == "@"
    assert sheet["E6"].value.startswith("00") and sheet["E6"].number_format == "@"
    assert sheet["G6"].data_type == "n" and sheet["G6"].number_format == INTEGER_FORMAT
    assert sheet["G5"].alignment.horizontal == sheet["G6"].alignment.horizontal == "center"
    assert sheet["I5"].alignment.horizontal == sheet["I6"].alignment.horizontal == "right"
    assert sheet["A5"].alignment.horizontal == sheet["A6"].alignment.horizontal == "left"
    assert sheet["G6"].border.left.style == sheet["G6"].border.right.style == "thin"
    assert sheet["I6"].number_format == MONEY_FORMAT
    assert sheet.page_setup.orientation == "landscape"
    assert sheet.page_setup.fitToWidth == 1 and sheet.page_setup.fitToHeight == 0
    assert sheet.print_title_rows == "$5:$5"
    # Totals under the table, per unit and per currency, outside the filter range.
    totals = footer(sheet)
    assert totals["Qoldiq · dona"][6] == 5 and totals["Qoldiq · kg"][6] == 1.125
    assert totals["Ombor qiymati · UZS"][12] == 4000.75 and totals["Ombor qiymati · USD"][12] == 13.95
    assert totals["Ombor qiymati · UZS"][14] == 2101.5
    total_row = sheet.max_row
    assert sheet.print_area == f"'Ombor'!$A$1:$R${total_row}"
    assert sheet[f"A{total_row}"].font.bold and sheet[f"A{total_row}"].border.top.style == "medium"
    summary = dict(book["Hisobot"].values)
    assert summary["Qatorlar soni"] == 3
    assert summary["Qoldiq · dona"] == 5
    assert summary["Qoldiq · kg"] == 1.125
    assert summary["Sotuv qiymati · UZS"] == 4000.75
    assert summary["Sotuv qiymati · USD"] == 13.95
    assert summary["Asl narx qiymati · UZS"] == 2101.5
    assert summary["Asl narx qiymati · USD"] == 9.9
    assert book["Hisobot"]["B2"].data_type == "s"
    assert book["Hisobot"]["B2"].value == tenant.name


def test_filter_summary_names_what_ids_point_to(client, inventory, tenant):
    category = inventory[1].product_variant.product.category
    category.name = "Ichimliklar"
    category.save(update_fields=["name"])
    book = workbook(
        client.get("/api/v1/inventory/stock/export/", {"category": category.pk, "sort": "qty_desc", "search": "Su"})
    )
    summary = dict(book["Hisobot"].values)
    assert summary["Kategoriya"] == "Ichimliklar"
    assert summary["Saralash"] == "Qoldiq: ko‘pdan kamga"
    assert summary["Qidiruv"] == "Su"
    assert "Kategoriya ID" not in summary
    assert "Kategoriya: Ichimliklar" in book.active["A2"].value
    other = CategoryFactory(name="Begona do‘kon kategoriyasi")
    book = workbook(client.get("/api/v1/inventory/stock/export/", {"category": other.pk}))
    assert dict(book["Hisobot"].values)["Kategoriya"] == "Topilmadi"


@pytest.mark.parametrize("allow_cost", [False, True])
def test_staff_cannot_export_even_with_stock_and_cost_permissions(client, inventory, tenant, allow_cost):
    staff = StaffFactory()
    employee = EmployeeFactory(user=staff, tenant=tenant)
    employee.permissions.add(Permission.objects.get(category="inventory", codename="view_stock"))
    if allow_cost:
        employee.permissions.add(Permission.objects.get(category="catalog", codename="view_cost_price"))
    client.force_authenticate(staff)
    assert client.get("/api/v1/inventory/stock/export/", {"scope": "all"}).status_code == 403
    employee.permissions.clear()
    assert client.get("/api/v1/inventory/stock/export/", {"scope": "all"}).status_code == 403


@pytest.mark.parametrize("role", ["staff", "platform_admin", "other_owner"])
def test_all_excel_downloads_reject_nonowners_including_direct_requests(client, tenant, role):
    if role == "staff":
        user = StaffFactory()
        employee = EmployeeFactory(user=user, tenant=tenant)
        employee.permissions.set(Permission.objects.all())
    elif role == "platform_admin":
        user = PlatformAdminFactory()
    else:
        other = TenantFactory()
        user = other.owner
        EmployeeFactory(user=user, tenant=other)
    client.force_authenticate(user)
    for endpoint in [
        "/api/v1/inventory/stock/export/",
        "/api/v1/inventory/stock/export/?scope=all",
        "/api/v1/sales/export/",
        "/api/v1/sales/counterparties/export/",
        "/api/v1/catalog/import/template/",
        "/api/v1/cashbox/expenses/export/",
        "/api/v1/cashbox/income/export/",
        "/api/v1/cashbox/reports/export/",
        "/api/v1/inventory/movements/export/",
        "/api/v1/inventory/documents/export/",
        "/api/v1/sales/debt-payments/export/",
        "/api/v1/inventory/supplier-directory/export/",
    ]:
        assert client.get(endpoint, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403, endpoint
        assert client.head(endpoint, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403, endpoint
        assert client.options(endpoint, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403, endpoint
    for endpoint in ["/api/v1/inventory/stock/export/", "/api/v1/sales/counterparties/export/"]:
        response = client.post(endpoint, {"ids": []}, format="json", HTTP_X_TENANT_ID=str(tenant.pk))
        assert response.status_code == 403, endpoint


def test_long_product_names_wrap_and_expand_their_own_rows(client, inventory):
    product = inventory[0].product_variant.product
    product.name = "11D Full Glue Himoya oynasi Redmi 12 Matoviy " * 4 + "(Model #03478)"
    product.save(update_fields=["name"])
    book = workbook(client.get("/api/v1/inventory/stock/export/", {"scope": "all"}))
    sheet = book.active
    row = next(row for row in sheet.iter_rows(min_row=6) if row[0].value == product.name)
    assert row[0].value.endswith("(Model #03478)")
    assert row[0].alignment.wrap_text
    assert row[0].font.bold
    assert sheet.column_dimensions["A"].width >= 60
    assert sheet.row_dimensions[row[0].row].height >= 78
    assert sheet.row_dimensions[row[0].row].height > sheet.row_dimensions[row[0].row + 1].height


def test_quantity_cells_show_zero_integers_and_fractions_without_dangling_separator():
    quantities = [Decimal("0.000"), Decimal("181.000"), Decimal("1.125"), Decimal("2.500")]
    book = workbook(
        excel_response(
            ["Mahsulot", "Qoldiq"],
            ([f"Item {index}", quantity] for index, quantity in enumerate(quantities)),
            "test.xlsx",
            formats={"Qoldiq": QUANTITY_FORMAT},
        )
    )
    cells = [row[1] for row in book.active.iter_rows(min_row=2)]
    assert [cell.value for cell in cells] == [0, 181, 1.125, 2.5]
    assert all(cell.data_type == "n" for cell in cells)
    assert [cell.number_format for cell in cells] == [
        INTEGER_FORMAT,
        INTEGER_FORMAT,
        QUANTITY_FORMAT,
        "#,##0.0;[Red](#,##0.0);0",
    ]
    assert "—" not in MONEY_FORMAT
    assert all(cell.alignment.horizontal == "center" for cell in cells)


def test_debt_report_keeps_negative_balances_and_currency_totals(client, tenant):
    CounterpartyFactory(
        tenant=tenant, debt_balance_uzs="100.50", debt_balance_usd="2.25", phone_number="+998901234567", name="Client A"
    )
    CounterpartyFactory(tenant=tenant, debt_balance_uzs="-20.25", debt_balance_usd="-0.50")
    CounterpartyFactory(debt_balance_uzs="99999")
    book = workbook(client.get("/api/v1/sales/counterparties/export/"))
    header, rows = table(book.active)
    assert header[:5] == ("Mijoz / hamkor", "Telefon", "Telefon 2", "Qarz UZS", "Qarz USD")
    assert len(rows) == 2
    summary = dict(book["Hisobot"].values)
    assert summary["Qarz UZS · Jami"] == 80.25
    assert summary["Qarz USD · Jami"] == 1.75
    assert footer(book.active)["Jami"][3:5] == (80.25, 1.75)
    phone = next(row[1] for row in book.active.iter_rows(min_row=6) if row[0].value == "Client A")
    assert phone.value == "+998901234567"
    assert phone.data_type == "s"


def test_debt_report_shows_due_dates_their_state_and_credit_limits(client, tenant):
    from apps.sales.models import CounterpartyDebtLimit
    from apps.sales.services.counterparty_queries import counterparty_business_date

    today = counterparty_business_date()
    late = CounterpartyFactory(
        tenant=tenant, name="Kechikkan", debt_balance_uzs="500", debt_due_date=today - timedelta(days=3)
    )
    CounterpartyDebtLimit.objects.create(counterparty=late, tenant=tenant, limit_uzs=Decimal("1000"))
    CounterpartyFactory(tenant=tenant, name="Muddatsiz", debt_balance_uzs="10")
    CounterpartyFactory(tenant=tenant, name="Hisobi toza", debt_balance_uzs="0", debt_balance_usd="0")
    book = workbook(client.get("/api/v1/sales/counterparties/export/", {"balance_status": "debtors"}))
    header, rows = table(book.active)
    by_name = {row[0]: dict(zip(header, row, strict=True)) for row in rows}
    assert set(by_name) == {"Kechikkan", "Muddatsiz"}
    assert by_name["Kechikkan"]["Qarz muddati"].date() == today - timedelta(days=3)
    assert by_name["Kechikkan"]["Muddat holati"] == "Muddati o‘tgan (3 kun)"
    assert by_name["Kechikkan"]["Nasiya limiti UZS"] == 1000
    assert by_name["Muddatsiz"]["Muddat holati"] == "Muddat belgilanmagan"
    assert by_name["Muddatsiz"]["Nasiya limiti UZS"] == "Cheklanmagan"
    assert dict(book["Hisobot"].values)["Qarzdorlik"] == "Faqat qarzdorlar"


def test_sales_report_totals_by_currency_and_preserves_tashkent_time(client, tenant, owner):
    first = SaleFactory(tenant=tenant, sold_by=owner, currency="USD", total_amount="10.25", refunded_amount="2.50")
    Sale.objects.filter(pk=first.pk).update(created_at=datetime(2026, 1, 1, 22, 30, tzinfo=dt_timezone.utc))
    SaleFactory(tenant=tenant, sold_by=owner, currency="UZS", total_amount="25000", refunded_amount="5000")
    SaleFactory(total_amount="99999")
    book = workbook(client.get("/api/v1/sales/export/"))
    summary = dict(book["Hisobot"].values)
    assert summary["Qatorlar soni"] == 2
    assert summary["Chek summasi · USD"] == 10.25
    assert summary["Qaytarilgan · USD"] == 2.5
    assert summary["Sof summa · USD"] == 7.75
    assert summary["Sof summa · UZS"] == 20000
    assert summary["Chegirma · UZS"] == 0
    header, rows = table(book.active)
    assert header[6:] == (
        "Valyuta", "Chegirma", "Aksiya", "Bonus bilan", "Chek summasi", "Qaytarilgan", "Sof summa",
    )
    row = next(row for row in rows if row[0] == first.receipt_number)
    assert row[1] == datetime(2026, 1, 2, 3, 30)
    assert row[3] == "Oddiy xaridor"  # A sale without a customer, named as on the Sales page.
    totals = footer(book.active)
    assert totals["Jami · USD"][10:] == (10.25, 2.5, 7.75)
    assert totals["Jami · UZS"][12] == 20000
    assert summary["Aksiya · UZS"] == 0
    filtered = workbook(client.get("/api/v1/sales/export/", {"currency": "USD", "payment_type": "cash"}))
    summary = dict(filtered["Hisobot"].values)
    assert summary["Valyuta"] == "USD" and summary["To‘lov turi"] == "Naqd"
    assert "Sof summa · UZS" not in summary


def test_sales_report_names_the_period_and_the_customer(client, tenant, owner):
    customer = CounterpartyFactory(tenant=tenant, name="Ali Valiyev")
    SaleFactory(tenant=tenant, sold_by=owner, counterparty=customer)
    book = workbook(
        client.get(
            "/api/v1/sales/export/",
            {"date_from": "2026-12-01", "date_to": "2026-12-31", "counterparty_id": customer.pk, "status": "completed"},
        )
    )
    summary = dict(book["Hisobot"].values)
    assert summary["Davr"] == "01.12.2026 – 31.12.2026"
    assert summary["Mijoz / hamkor"] == "Ali Valiyev"
    assert summary["Holat"] == "Tugallangan"
    assert "Kontragent ID" not in summary and "Boshlanish sanasi" not in summary
    assert book.active["A2"].value == (
        f"{tenant.name} · Davr: 01.12.2026 – 31.12.2026 · Holat: Tugallangan · Mijoz / hamkor: Ali Valiyev"
    )


def test_sales_report_can_list_every_receipt_line(client, tenant, owner):
    customer = CounterpartyFactory(tenant=tenant, name="Ali Valiyev")
    sale = SaleFactory(tenant=tenant, sold_by=owner, counterparty=customer, payment_type="debt", total_amount="27100")
    milk = ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, name="Sut"), name="1 l", unit="litr")
    SaleItemFactory(
        sale=sale, product_variant=milk, quantity=Decimal("2"), unit_price=Decimal("12000"), total_price=Decimal("22800"),
        voided_quantity=Decimal("1"),
        product_snapshot={"product_name": "Sut", "product_variant_name": "1 l", "product_sku": milk.sku, "unit": "litr",
                          "discount": {"version": 1, "amount": "1200.00"}},
    )
    SaleItemFactory(sale=sale, product_variant=ProductVariantFactory(tenant=tenant), total_price=Decimal("4300"))
    SaleFactory(tenant=TenantFactory())  # Another shop's sale stays out.
    response = client.get("/api/v1/sales/export/", {"lines": "1", "counterparty_id": customer.pk})
    book = workbook(response)
    assert "ilbi-savdolar-tovarlar.xlsx" in response["Content-Disposition"]
    sheet = book.active
    assert sheet["A1"].value == "Savdolar: tovarlar bilan"
    assert sheet["A2"].value == f"{tenant.name} · Mijoz / hamkor: Ali Valiyev"
    header, rows = table(sheet)
    assert header[6:] == (
        "Tovar", "Variant", "SKU", "Birlik", "Miqdor", "Qaytarildi", "Narx", "Chegirma", "Aksiya", "Summa", "Valyuta",
    )
    assert len(rows) == 2
    line = dict(zip(header, rows[0], strict=True))
    assert (line["Chek"], line["Mijoz / hamkor"], line["To‘lov"]) == (sale.receipt_number, "Ali Valiyev", "Nasiya")
    assert (line["Tovar"], line["Variant"], line["Birlik"]) == ("Sut", "1 l", "litr")
    assert (line["Miqdor"], line["Qaytarildi"], line["Narx"], line["Chegirma"], line["Summa"]) == (2, 1, 12000, 1200, 22800)
    assert rows[1][header.index("Chegirma")] == 0
    assert (line["Aksiya"], rows[1][header.index("Aksiya")]) == (0, 0)
    assert footer(sheet)["Jami · UZS"][header.index("Summa")] == 27100
    assert "Qator" in dict(book["Hisobot"].values)


def test_empty_report_and_import_template_remain_usable(client):
    book = workbook(client.get("/api/v1/inventory/stock/export/", {"scope": "all"}))
    header, rows = table(book.active)
    assert header[0] == "Mahsulot" and rows == []
    assert book.active.max_row == 5  # No totals under an empty table.
    assert dict(book["Hisobot"].values)["Qatorlar soni"] == 0
    template = workbook(client.get("/api/v1/catalog/import/template/"))
    assert list(next(template.active.values)) == TEMPLATE_HEADERS
    assert template.active.max_row == 1
    assert "Qo‘llanma" in template.sheetnames
    template.active.append(["Example", "Test", "Standart", "kg", "0012345678905", 0, "", 0, 100, "UZS", 0])
    output = io.BytesIO()
    template.save(output)
    preview = client.post(
        "/api/v1/catalog/import/preview/",
        {
            "file": SimpleUploadedFile("template.xlsx", output.getvalue(), content_type=XLSX_MIME),
        },
    )
    assert preview.status_code == 201, preview.data
    assert preview.data["rows"][0]["errors"] == {}
    assert preview.data["rows"][0]["data"]["barcode"] == "0012345678905"
