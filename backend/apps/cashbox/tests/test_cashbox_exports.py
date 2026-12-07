import io
from datetime import date
from decimal import Decimal

import pytest
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.cashbox.models import CashExpense, CashIncome, CashShift
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core.spreadsheets import XLSX_MIME
from apps.permissions.models import Permission
from apps.sales.models import Sale
from tests.excel import footer, table
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

EXPORTS = (
    "/api/v1/cashbox/expenses/export/",
    "/api/v1/cashbox/income/export/",
    "/api/v1/cashbox/reports/export/",
)


@pytest.fixture
def client(owner, tenant):
    owner.first_name, owner.last_name = "Jasur", "Rahimov"
    owner.save(update_fields=["first_name", "last_name"])
    client = APIClient()
    client.force_authenticate(owner)
    return client


def workbook(response):
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    return load_workbook(io.BytesIO(response.content))


def summary(book):
    return dict((row[0], row[1]) for row in book["Hisobot"].values if row[0] is not None)


def record(kind, tenant, owner, amount, label, day, currency="UZS", note=""):
    method, field = (CashboxService.record_expense, "category") if kind == "expense" else (
        CashboxService.record_income, "source")
    return method(tenant=tenant, user=owner, amount=Decimal(amount), currency=currency, note=note, date=day,
                  **{field: label})


@pytest.mark.parametrize("kind", ["expense", "income"])
def test_cash_entry_files_follow_the_days_and_search_of_the_list(client, tenant, owner, kind):
    record(kind, tenant, owner, "500000", "Ijara", date(2026, 11, 3), note="Noyabr")
    record(kind, tenant, owner, "20000", "Suv", date(2026, 11, 15))
    record(kind, tenant, owner, "15", "Ijara", date(2026, 11, 20), currency="USD")
    record(kind, tenant, owner, "70000", "Ijara", date(2026, 12, 1))  # After the chosen days.
    other = TenantFactory()  # Opens its own shift.
    record(kind, other, other.owner, "999", "Ijara", date(2026, 11, 10))  # Another shop.
    url = "/api/v1/cashbox/expenses/export/" if kind == "expense" else "/api/v1/cashbox/income/export/"

    response = client.get(url, {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    book = workbook(response)
    name = "ilbi-kassa-chiqimlari.xlsx" if kind == "expense" else "ilbi-kassa-kirimlari.xlsx"
    assert name in response["Content-Disposition"]
    sheet = book.active
    assert sheet["A2"].value == f"{tenant.name} · Davr: 01.11.2026 – 30.11.2026"
    header, rows = table(sheet)
    kind_header = "Toifa" if kind == "expense" else "Manba"
    assert header[:5] == ("Sana", kind_header, "Summa", "Valyuta", "Izoh")
    assert [(row[0].date(), row[1], row[2], row[3]) for row in rows] == [
        (date(2026, 11, 20), "Ijara", 15, "USD"),
        (date(2026, 11, 15), "Suv", 20000, "UZS"),
        (date(2026, 11, 3), "Ijara", 500000, "UZS"),
    ]
    first = dict(zip(header, rows[2], strict=True))
    assert (first["Izoh"], first["Z-hisobot"]) == ("Noyabr", "Ochiq smena")
    assert "Jasur Rahimov" in rows[2]
    totals = footer(sheet)
    assert totals["Jami · UZS"][2] == 520000 and totals["Jami · USD"][2] == 15
    lines = summary(book)
    assert lines["Ijara · UZS"] == 500000 and lines["Suv · UZS"] == 20000 and lines["Ijara · USD"] == 15
    assert lines["Summa · USD"] == 15

    rows = table(workbook(client.get(url, {"search": "suv"})).active)[1]
    assert [row[1] for row in rows] == ["Suv"]


def test_cash_entries_name_the_z_report_that_closed_them(client, tenant, owner):
    record("expense", tenant, owner, "1000", "Paket", date(2026, 11, 3))
    report = CashboxService.close_shift(
        tenant=tenant, user=owner, actual_cash_uzs=Decimal("0"), actual_cash_usd=Decimal("0"),
    )
    header, rows = table(workbook(client.get("/api/v1/cashbox/expenses/export/")).active)
    assert rows[0][header.index("Z-hisobot")] == f"Z-#{report.pk}"
    CashExpense.objects.update(shift=None, shift_report=None)  # Rows from before shifts were tracked.
    header, rows = table(workbook(client.get("/api/v1/cashbox/expenses/export/")).active)
    assert rows[0][header.index("Z-hisobot")] == "—"


def test_z_report_file_gives_a_row_per_currency_used_and_totals(client, tenant, owner):
    CashShift.objects.filter(tenant=tenant, closed_at__isnull=True).update(opening_cash_uzs=Decimal("50000"))
    for number, (payment, currency, amount) in enumerate(
        [("cash", "UZS", "100000"), ("card", "UZS", "40000"), ("debt", "UZS", "25000"), ("cash", "USD", "30")],
    ):
        Sale.objects.create(tenant=tenant, sold_by=owner, receipt_number=f"R{number}", payment_type=payment,
                            currency=currency, total_amount=Decimal(amount), status=Sale.STATUS_COMPLETED)
    record("income", tenant, owner, "10000", "Paynet", None)
    record("expense", tenant, owner, "15000", "Suv", None)
    first = CashboxService.close_shift(
        tenant=tenant, user=owner, actual_cash_uzs=Decimal("140000"), actual_cash_usd=Decimal("30"),
        discrepancy_reason="Qaytim xato", staff_notes="Tinch kun",
    )
    CashboxService.open_shift(tenant=tenant, user=owner, opening_cash_uzs=Decimal("0"), opening_cash_usd=Decimal("0"))
    Sale.objects.create(tenant=tenant, sold_by=owner, receipt_number="R9", payment_type="cash", currency="UZS",
                        total_amount=Decimal("8000"), status=Sale.STATUS_COMPLETED)
    second = CashboxService.close_shift(tenant=tenant, user=owner, actual_cash_uzs=Decimal("8000"), actual_cash_usd=Decimal("0"))

    response = client.get("/api/v1/cashbox/reports/export/")
    book = workbook(response)
    assert "ilbi-z-hisobotlar.xlsx" in response["Content-Disposition"]
    sheet = book.active
    assert sheet["A1"].value == "Kassa Z-hisobotlari (yopilgan smenalar)"
    header, rows = table(sheet)
    assert [(row[0], row[3]) for row in rows] == [
        (f"Z-#{second.pk}", "UZS"), (f"Z-#{first.pk}", "UZS"), (f"Z-#{first.pk}", "USD"),
    ]
    uzs = dict(zip(header, rows[1], strict=True))
    assert uzs["Yopgan xodim"] == "Jasur Rahimov"
    assert (uzs["Boshlang‘ich naqd"], uzs["Naqd savdo"], uzs["Qo‘shimcha kirim"], uzs["Chiqim"]) == (50000, 100000, 10000, 15000)
    assert (uzs["Kutilgan naqd"], uzs["Sanalgan naqd"], uzs["Tafovut"]) == (145000, 140000, -5000)
    assert (uzs["Karta savdo"], uzs["Nasiya savdo"]) == (40000, 25000)
    assert (uzs["Tafovut holati"], uzs["Tafovut sababi"], uzs["Izoh"]) == ("Kamomad", "Qaytim xato", "Tinch kun")
    assert uzs["Smena ochilgan"] is not None and uzs["Smena yopilgan"] is not None
    usd = dict(zip(header, rows[2], strict=True))
    assert (usd["Naqd savdo"], usd["Tafovut holati"], usd["Tafovut sababi"]) == (30, "Aniq", None)
    totals = footer(sheet)
    assert totals["Jami · UZS"][header.index("Naqd savdo")] == 108000
    assert totals["Jami · UZS"][header.index("Tafovut")] == -5000
    assert totals["Jami · UZS"][header.index("Kutilgan naqd")] is None  # Balances are not added up.
    assert totals["Jami · USD"][header.index("Naqd savdo")] == 30
    lines = summary(book)
    assert lines["Z-hisobotlar soni"] == 2 and lines["Naqd savdo · UZS"] == 108000

    second_day = second.date.isoformat()
    rows = table(workbook(client.get("/api/v1/cashbox/reports/export/", {"search": str(second.pk)})).active)[1]
    assert [row[0] for row in rows] == [f"Z-#{second.pk}"]
    rows = table(workbook(client.get("/api/v1/cashbox/reports/export/", {"date_from": second_day, "date_to": second_day})).active)[1]
    assert len(rows) == 3
    assert CashIncome.objects.filter(shift_report=first).count() == 1


@pytest.mark.parametrize("url", EXPORTS)
def test_cash_files_refuse_a_reversed_or_unreadable_range(client, url):
    assert client.get(url, {"date_from": "2026-12-02", "date_to": "2026-12-01"}).status_code == 400
    assert client.get(url, {"date_from": "kecha"}).status_code == 400


@pytest.mark.parametrize("url", EXPORTS)
def test_cash_files_are_for_the_owner_only(tenant, url):
    staff = StaffFactory()
    employee = EmployeeFactory(user=staff, tenant=tenant)
    employee.permissions.add(Permission.objects.get(category="cashbox", codename="view_cashbox"))
    client = APIClient()
    client.force_authenticate(staff)
    assert client.get(url, HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 403
    # The lists themselves stay open to that cashier.
    assert client.get(url.replace("export/", ""), HTTP_X_TENANT_ID=str(tenant.pk)).status_code == 200
