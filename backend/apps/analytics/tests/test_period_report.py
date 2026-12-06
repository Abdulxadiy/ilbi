"""Period (monthly) report: every breakdown adds up to the day-by-day totals; titles, the screen,
the workbook of several sheets, access and the desktop."""
import io
from datetime import date, time, timedelta
from decimal import Decimal as D

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.analytics.services.daily_summary_service import DailySummaryService
from apps.analytics.services.period_report_service import PeriodReportService, report_file_name, report_title
from apps.cashbox.services.cashbox_service import CashboxService
from apps.desktop_sync.protocol import allowed
from apps.inventory.models import Supplier
from apps.inventory.services.supplier_ledger_service import SupplierLedgerService
from apps.sales.models import Sale
from apps.analytics.tests.test_daily_summary import client_for, goods, local, sell, staff_with
from tests.excel import footer, table
from tests.factories import CategoryFactory, ProductFactory, ProductVariantFactory, StaffFactory, EmployeeFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/analytics/period-report/"
EXPORT = "/api/v1/analytics/period-report/export/"


def variant(tenant, category, name, variant_name="Standart"):
    return ProductVariantFactory(
        tenant=tenant, product=ProductFactory(tenant=tenant, category=category, name=name), name=variant_name,
    )


@pytest.fixture
def shop(tenant, owner):
    """Two days of a small shop: two sellers, three goods in two categories, a return, a discount."""
    today = timezone.localdate()
    first = today - timedelta(days=1)
    owner.first_name, owner.last_name = "Jasur", "Rahimov"
    owner.save(update_fields=["first_name", "last_name"])
    cashier = StaffFactory(first_name="Dilnoza", last_name="Karimova")
    EmployeeFactory(user=cashier, tenant=tenant)
    food = CategoryFactory(tenant=tenant, currency="UZS", name="Oziq-ovqat")
    drinks = CategoryFactory(tenant=tenant, currency="UZS", name="Ichimliklar")
    milk, bread, tea = variant(tenant, food, "Sut"), variant(tenant, food, "Non"), variant(tenant, drinks, "Choy", "100 g")

    sell(tenant, cashier, local(first, time(10)), [(milk, "2", "24000", "9000"), (bread, "3", "12000", "3000")])
    sell(tenant, owner, local(first, time(11)), [(tea, "1", "21000", "15000", "18750")], payment=Sale.PAYMENT_CARD)
    # Three teas on credit, one returned later: two stay sold.
    sell(tenant, owner, local(today, time(9)), [(tea, "3", "63000", "15000", None, "1")],
         payment=Sale.PAYMENT_DEBT, status=Sale.STATUS_PARTIALLY_VOIDED)
    discounted = sell(tenant, cashier, local(today, time(12)), [(milk, "1", "11400", "9000")])
    line = discounted.items.get()
    line.product_snapshot = {"discount": {"version": 1, "kind": "percent", "value": "5", "line": "600.00", "receipt": "0.00", "amount": "600.00"}}
    line.save(update_fields=["product_snapshot"])
    # Other currency stays out of a UZS report.
    sell(tenant, owner, local(today), [(goods(tenant, "USD", "Telefon"), "1", "100", "80")], currency="USD")

    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("40000"), category="Ijara", date=first)
    CashboxService.record_expense(tenant=tenant, user=cashier, amount=D("5000"), category="Dastavka", date=today, note="Non olib kelish")
    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("7000"), category="Dastavka", date=today)
    # A supplier paid in cash is a supplier payment, not an expense.
    supplier = Supplier.objects.create(tenant=tenant, name="Sut zavodi")
    SupplierLedgerService.pay(supplier, actor=owner, amount="4000", currency="UZS", method="cash")
    return {"start": first, "end": today, "owner": owner, "cashier": cashier, "milk": milk, "bread": bread, "tea": tea}


def test_every_breakdown_adds_up_to_the_day_by_day_totals(tenant, shop):
    built = PeriodReportService.build(tenant=tenant, start=shop["start"], end=shop["end"])
    totals = built["totals"]
    daily = DailySummaryService.build(tenant=tenant, start=shop["start"], end=shop["end"])["totals"]
    assert totals == daily
    assert totals["sales"] == D("24000") + D("12000") + D("21000") + D("42000") + D("11400")
    for rows in (built["products"], built["categories"], built["sellers"]):
        assert sum(row["sales"] for row in rows) == totals["sales"]
        assert sum(row["profit"] for row in rows) == totals["gross_profit"]
        assert sum(row["discount"] for row in rows) == totals["discount"] == D("600.00")
    assert sum(row["receipts"] for row in built["sellers"]) == totals["receipts"] == 4
    assert sum(row["returned"] for row in built["sellers"]) == totals["returned"] == D("21000.00")
    assert sum(row["amount"] for row in built["payments"]) == totals["sales"]
    assert sum(row["amount"] for row in built["expense_kinds"]) == totals["expenses"] == D("52000.00")

    # Goods by what they brought in, with what stayed sold.
    assert [row["product"] for row in built["products"]] == ["Choy", "Sut", "Non"]
    tea = built["products"][0]
    assert (tea["variant"], tea["category"], tea["quantity"]) == ("100 g", "Ichimliklar", D("3"))
    assert (tea["sales"], tea["cost"], tea["profit"]) == (D("63000.00"), D("45000.00"), D("15750.00"))
    assert tea["margin"] == D("0.2500") and tea["share"] == (D("63000") / totals["sales"]).quantize(D("0.0001"))
    assert [(row["name"], row["products"]) for row in built["categories"]] == [("Ichimliklar", 1), ("Oziq-ovqat", 2)]

    sellers = {row["name"]: row for row in built["sellers"]}
    assert set(sellers) == {"Jasur Rahimov", "Dilnoza Karimova"}
    assert (sellers["Jasur Rahimov"]["receipts"], sellers["Jasur Rahimov"]["card"], sellers["Jasur Rahimov"]["debt"]) == (2, D("21000.00"), D("42000.00"))
    assert sellers["Dilnoza Karimova"]["average"] == D("47400.00") / 2
    assert [(row["category"], row["count"], row["amount"]) for row in built["expense_kinds"]] == [
        ("Ijara", 1, D("40000.00")), ("Dastavka", 2, D("12000.00")),
    ]
    sections = {section["key"]: section for section in built["overview"]}
    assert list(sections) == ["sales", "profit", "payments", "stock", "top_products", "expense_kinds"]
    assert sections["sales"]["rows"][2]["value"] == (totals["sales"] / 4).quantize(D("0.01"))
    assert sections["payments"]["rows"][2]["note"].startswith("1 ta chek · savdoning ")


def test_a_whole_month_is_named_as_a_month():
    assert report_title(date(2026, 11, 1), date(2026, 11, 30)) == "Oylik hisobot: Noyabr 2026"
    assert report_file_name(date(2026, 2, 1), date(2026, 2, 28), "USD") == "ilbi-oylik-hisobot-2026-02-USD.xlsx"
    assert report_title(date(2026, 11, 1), date(2026, 11, 29)) == "Davr hisoboti"
    assert report_file_name(date(2026, 11, 2), date(2026, 12, 1), "UZS") == "ilbi-davr-hisoboti-2026-11-02-2026-12-01-UZS.xlsx"


def test_the_screen_gets_the_overview_and_the_top_goods(tenant, shop):
    period = {"date_from": shop["start"].isoformat(), "date_to": shop["end"].isoformat()}
    response = client_for(shop["owner"], tenant).get(URL, period)
    assert response.status_code == 200, response.data
    body = response.json()
    assert (body["currency"], body["title"], body["products_count"]) == ("UZS", "Davr hisoboti", 3)
    assert body["totals"]["sales"] == "110400.00"
    assert body["products"][0]["product"] == "Choy" and body["products"][0]["margin"] == "0.2500"
    assert body["overview"][0]["rows"][0] == {
        "key": "sales", "label": "Savdo", "value": "110400.00", "kind": "money", "note": "Qaytarilgan tovarlarsiz, chegirmadan keyin.",
    }
    assert {note["label"] for note in body["notes"]} >= {"Savdo", "Marja", "Sotuvchilar"}
    refused = client_for(shop["owner"], tenant).get(URL, {"date_from": "2025-01-01", "date_to": "2026-12-31"})
    assert refused.status_code == 400 and "366" in refused.json()["detail"]


def test_the_workbook_has_a_sheet_for_each_side(tenant, shop):
    totals = PeriodReportService.build(tenant=tenant, start=shop["start"], end=shop["end"])["totals"]
    period = {"date_from": shop["start"].isoformat(), "date_to": shop["end"].isoformat()}
    response = client_for(shop["owner"], tenant).get(EXPORT, period)
    assert response.status_code == 200
    assert f"ilbi-davr-hisoboti-{shop['start'].isoformat()}-{shop['end'].isoformat()}-UZS.xlsx" in response["Content-Disposition"]
    book = load_workbook(io.BytesIO(response.content))
    assert book.sheetnames == ["Umumiy", "Kunma-kun", "Tovarlar", "Kategoriyalar", "Sotuvchilar", "Xarajatlar", "Qo‘llanma"]

    overview = book["Umumiy"]
    assert overview["A1"].value == "Davr hisoboti (UZS)"
    assert overview["A2"].value == f"{tenant.name} · Davr: {shop['start']:%d.%m.%Y} – {shop['end']:%d.%m.%Y} · Valyuta: UZS"
    labels = [row[0] for row in overview.iter_rows(values_only=True)]
    lines = {row[0]: row for row in overview.iter_rows(min_row=5, values_only=True) if row[0]}
    assert lines["Savdo va cheklar"][1:] == ("UZS", "Izoh")  # The first section's header.
    assert lines["Savdo"][1] == 110400 and lines["Cheklar soni"][1] == 4
    assert lines["Marja"][1] == pytest.approx(float(totals["gross_profit"] / totals["sales"]), abs=0.0001)
    assert overview.cell(row=labels.index("Marja") + 1, column=2).number_format.startswith("0.0%")
    assert "Choy (100 g)" in lines and lines["Ijara"][2] == "1 ta yozuv"

    header, rows = table(book["Tovarlar"])
    assert header[:6] == ("Mahsulot", "Variant", "Kategoriya", "SKU", "Birlik", "Sotildi")
    assert [row[0] for row in rows] == ["Choy", "Sut", "Non"]
    assert rows[0][2] == "Ichimliklar" and rows[0][4] == "dona"
    assert footer(book["Tovarlar"])["Jami"][6] == 110400
    assert book["Tovarlar"]["A1"].value.startswith("Tovarlar bo‘yicha · Davr hisoboti")

    _, categories = table(book["Kategoriyalar"])
    assert [row[0] for row in categories] == ["Ichimliklar", "Oziq-ovqat"]
    header, sellers = table(book["Sotuvchilar"])
    assert {row[0] for row in sellers} == {"Jasur Rahimov", "Dilnoza Karimova"}
    assert footer(book["Sotuvchilar"])["Jami"][header.index("Cheklar")] == 4
    _, expenses = table(book["Xarajatlar"])
    assert [(row[1], row[3], row[4]) for row in expenses] == [
        ("Ijara", "Jasur Rahimov", 40000), ("Dastavka", "Dilnoza Karimova", 5000), ("Dastavka", "Jasur Rahimov", 7000),
    ]
    assert expenses[1][2] == "Non olib kelish"
    assert footer(book["Xarajatlar"])["Jami"][4] == 52000
    _, days = table(book["Kunma-kun"])
    assert [row[0].date() for row in days] == [shop["start"], shop["end"]]
    assert any(row[0] == "Marja" for row in table(book["Qo‘llanma"])[1])


def test_a_month_without_sales_still_opens(tenant, owner):
    response = client_for(owner, tenant).get(EXPORT, {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    assert response.status_code == 200
    assert "ilbi-oylik-hisobot-2026-11-UZS.xlsx" in response["Content-Disposition"]
    book = load_workbook(io.BytesIO(response.content))
    assert book["Umumiy"]["A1"].value == "Oylik hisobot: Noyabr 2026 (UZS)"
    assert table(book["Tovarlar"])[1] == []
    assert len(table(book["Kunma-kun"])[1]) == 30


def test_only_people_who_see_costs_and_the_dashboard_open_it(tenant, platform_admin):
    assert client_for(staff_with(tenant, "analytics.view_dashboard", "catalog.view_cost_price"), tenant).get(URL).status_code == 200
    assert client_for(staff_with(tenant, "analytics.view_dashboard"), tenant).get(EXPORT).status_code == 403
    assert client_for(staff_with(tenant, "catalog.view_cost_price"), tenant).get(URL).status_code == 403
    assert client_for(platform_admin).get(URL).status_code == 403


def test_the_desktop_forwards_it_to_the_server():
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    for path in ("analytics/period-report/", "analytics/period-report/export/"):
        assert path.startswith(LIVE_ONLY_PREFIXES)
        assert not allowed("POST", path)
