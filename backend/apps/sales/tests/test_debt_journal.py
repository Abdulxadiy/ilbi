"""Nasiya daftari: the shop's debt payments in one list with a calendar range, and its Excel file."""

import io
from datetime import date, datetime, time
from decimal import Decimal

import pytest
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.core.spreadsheets import XLSX_MIME
from apps.permissions.models import Permission
from apps.sales.models import DebtPayment
from tests.excel import footer, table
from tests.factories import CounterpartyFactory, EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

JOURNAL = "/api/v1/sales/debt-payments/"
EXPORT = "/api/v1/sales/debt-payments/export/"


@pytest.fixture
def client(owner, tenant):
    owner.first_name, owner.last_name = "Jasur", "Rahimov"
    owner.save(update_fields=["first_name", "last_name"])
    client = APIClient()
    client.force_authenticate(owner)
    return client


def paid(tenant, customer, user, amount, day, *, currency="UZS", kind="cash", correction=False, note="",
         clock=time(12), **extra):
    payment = DebtPayment.objects.create(
        tenant=tenant, counterparty=customer, amount=Decimal(amount), currency=currency, payment_type=kind,
        recorded_by=user, is_correction=correction, note=note, **extra,
    )
    DebtPayment.objects.filter(pk=payment.pk).update(paid_at=timezone.make_aware(datetime.combine(day, clock)))
    return payment


@pytest.fixture
def journal(tenant, owner):
    """Two customers of the shop with November and December payments, and one of another shop."""
    dilnoza = CounterpartyFactory(tenant=tenant, name="Dilnoza Karimova", phone_number="+998901112233")
    bekzod = CounterpartyFactory(tenant=tenant, name="Bekzod Aliyev", phone_number="+998935554433")
    paid(tenant, dilnoza, owner, "150000", date(2026, 11, 3), note="Noyabr qarzi")
    paid(tenant, bekzod, owner, "80000", date(2026, 11, 10), kind="card")
    paid(tenant, dilnoza, owner, "20", date(2026, 11, 12), currency="USD", exchange_rate=Decimal("12650"),
         converted_amount_uzs=Decimal("63250.00"))
    paid(tenant, bekzod, owner, "-5000", date(2026, 11, 20), kind="none", correction=True, note="Xato kiritilgan")
    paid(tenant, dilnoza, owner, "30000", date(2026, 12, 1))  # After the chosen days.
    other = TenantFactory()
    stranger = CounterpartyFactory(tenant=other, name="Begona mijoz")
    paid(other, stranger, other.owner, "999", date(2026, 11, 5))  # Another shop.
    return dilnoza, bekzod


def workbook(response):
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    return load_workbook(io.BytesIO(response.content))


def test_journal_lists_the_shops_payments_of_the_chosen_days_with_totals(client, journal):
    response = client.get(JOURNAL, {"date_from": "2026-11-01", "date_to": "2026-11-30", "page": 1})

    assert response.status_code == 200, response.data
    assert response.data["count"] == 4
    assert [(row["counterparty_name"], row["amount"], row["currency"]) for row in response.data["results"]] == [
        ("Bekzod Aliyev", "-5000.00", "UZS"),
        ("Dilnoza Karimova", "20.00", "USD"),
        ("Bekzod Aliyev", "80000.00", "UZS"),
        ("Dilnoza Karimova", "150000.00", "UZS"),
    ]
    assert response.data["results"][1]["counterparty_phone"] == "+998901112233"
    summary = response.data["summary"]
    assert summary["count"] == 4
    assert summary["totals"] == [
        {"currency": "UZS", "count": 3, "corrections_count": 1, "paid": "230000.00", "cash": "150000.00",
         "card": "80000.00", "corrections": "-5000.00", "net": "225000.00"},
        {"currency": "USD", "count": 1, "corrections_count": 0, "paid": "20.00", "cash": "20.00",
         "card": "0.00", "corrections": "0.00", "net": "20.00"},
    ]


def test_journal_filters_by_search_customer_kind_currency_and_entry(client, journal):
    dilnoza, bekzod = journal

    def names(**params):
        response = client.get(JOURNAL, {"date_from": "2026-11-01", "date_to": "2026-11-30", **params})
        assert response.status_code == 200, response.data
        return [(row["counterparty_name"], row["amount"]) for row in response.data["results"]]

    assert names(search="5554433") == [("Bekzod Aliyev", "-5000.00"), ("Bekzod Aliyev", "80000.00")]
    assert names(search="noyabr") == [("Dilnoza Karimova", "150000.00")]
    assert names(counterparty_id=dilnoza.pk) == [("Dilnoza Karimova", "20.00"), ("Dilnoza Karimova", "150000.00")]
    assert names(payment_type="card") == [("Bekzod Aliyev", "80000.00")]
    assert names(currency="USD") == [("Dilnoza Karimova", "20.00")]
    assert names(kind="corrections") == [("Bekzod Aliyev", "-5000.00")]
    assert len(names(kind="payments", payment_type="", currency="")) == 3
    assert client.get(JOURNAL).data["count"] == 5  # No days chosen: the whole history.


@pytest.mark.parametrize("params, field", [
    ({"date_from": "2026-11-30", "date_to": "2026-11-01"}, "date_to"),
    ({"date_from": "30.11.2026"}, "date_from"),
    ({"payment_type": "debt"}, "payment_type"),
])
def test_journal_and_file_refuse_unreadable_filters(client, journal, params, field):
    for url in (JOURNAL, EXPORT):
        response = client.get(url, params)
        assert response.status_code == 400 and field in response.data, (url, response.data)


def test_journal_file_has_names_totals_and_the_chosen_filters(client, tenant, journal):
    dilnoza, _ = journal
    response = client.get(EXPORT, {"date_from": "2026-11-01", "date_to": "2026-11-30"})
    book = workbook(response)

    assert "ilbi-qarz-tolovlari.xlsx" in response["Content-Disposition"]
    sheet = book.active
    assert sheet["A1"].value == "Nasiya daftari: qarz to‘lovlari"
    assert sheet["A2"].value == f"{tenant.name} · Davr: 01.11.2026 – 30.11.2026 · Yozuvlar soni: 4 ta"
    header, rows = table(sheet)
    assert header == ("Vaqt (Toshkent)", "Mijoz / hamkor", "Telefon", "Yozuv", "To‘lov turi", "Summa", "Valyuta",
                      "Kurs", "So‘m qarziga o‘tdi", "Qabul qilgan do‘kon", "Qabul qildi", "Izoh")
    assert [(row[0].date(), *row[1:7]) for row in rows] == [
        (date(2026, 11, 20), "Bekzod Aliyev", "+998935554433", "Tuzatish", "Hisob tuzatish", -5000, "UZS"),
        (date(2026, 11, 12), "Dilnoza Karimova", "+998901112233", "To‘lov", "Naqd", 20, "USD"),
        (date(2026, 11, 10), "Bekzod Aliyev", "+998935554433", "To‘lov", "Karta", 80000, "UZS"),
        (date(2026, 11, 3), "Dilnoza Karimova", "+998901112233", "To‘lov", "Naqd", 150000, "UZS"),
    ]
    usd = dict(zip(header, rows[1], strict=True))
    assert (usd["Kurs"], usd["So‘m qarziga o‘tdi"]) == (12650, 63250)
    first = dict(zip(header, rows[3], strict=True))
    assert (first["Qabul qilgan do‘kon"], first["Qabul qildi"], first["Izoh"]) == (
        tenant.name, "Jasur Rahimov", "Noyabr qarzi")
    totals = footer(sheet)
    assert totals["Jami · UZS"][5] == 225000 and totals["Jami · USD"][5] == 20

    report = {row[0]: row[1:] for row in book["Hisobot"].values if row[0] is not None}
    assert report["Yozuvlar soni"][0] == "4 ta"
    assert report["To‘lov · Naqd · UZS"][0] == 150000
    assert report["To‘lov · Karta · UZS"][0] == 80000
    assert report["Tuzatish · Hisob tuzatish · UZS"][0] == -5000
    assert report["To‘lov · Naqd · USD"][0] == 20

    filtered = workbook(client.get(EXPORT, {"counterparty_id": dilnoza.pk, "payment_type": "cash",
                                            "kind": "payments", "currency": "UZS"}))
    report = {row[0]: row[1:] for row in filtered["Hisobot"].values if row[0] is not None}
    assert report["Mijoz / hamkor"][0] == "Dilnoza Karimova"
    assert report["To‘lov turi"][0] == "Naqd"
    assert report["Yozuvlar"][0] == "Faqat to‘lovlar"
    assert report["Valyuta"][0] == "UZS"
    _, rows = table(filtered.active)
    assert [row[5] for row in rows] == [30000, 150000]


def staff_with(tenant, *codes):
    user = StaffFactory(first_name="Menejer", last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename,
                                                         defaults={"name": codename})
        employee.permissions.add(permission)
    return user


def test_cashier_sees_the_journal_but_only_the_owner_downloads_it(tenant, journal):
    client = APIClient()
    client.force_authenticate(staff_with(tenant, "sales.record_debt_payment"))
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    assert client.get(JOURNAL).status_code == 200
    assert client.get(EXPORT).status_code == 403
    assert client.post(JOURNAL, {}).status_code == 405

    nobody = APIClient()
    nobody.force_authenticate(staff_with(tenant))
    nobody.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    assert nobody.get(JOURNAL).status_code == 403
