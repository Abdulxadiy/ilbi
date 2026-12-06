"""Ta’minotchilar bilan hisob-kitob in Excel: the supplier list's filters and any days of turnover."""

import io
from datetime import timedelta

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.core.spreadsheets import XLSX_MIME
from apps.inventory.models import Supplier
from apps.inventory.tests.test_supplier_ledger import SUPPLIERS, client_for, complete_intake, pay, variant
from tests.excel import footer, table
from tests.factories import TenantFactory

pytestmark = pytest.mark.django_db
EXPORT = "/api/v1/inventory/supplier-directory/export/"


@pytest.fixture
def owner_client(tenant):
    return client_for(tenant.owner)


@pytest.fixture
def suppliers(owner_client, tenant):
    """Baraka: an old opening debt, a som and a late dollar intake, one payment. Sharq: paid ahead.
    An archived card with no money yet, and another shop's supplier."""
    today = timezone.localdate()
    baraka = Supplier.objects.create(tenant=tenant, name="Baraka Savdo", tax_id="301234567",
                                     legal_name="“Baraka Savdo” MChJ", phone_number="+998901234567")
    sharq = Supplier.objects.create(tenant=tenant, name="Sharq Ulgurji")
    Supplier.objects.create(tenant=tenant, name="Arxiv Ta’minot", is_active=False)
    opening = owner_client.post(f"{SUPPLIERS}{baraka.pk}/corrections/", {
        "kind": "opening", "amount": "50000", "currency": "UZS", "note": "Eski daftar",
        "occurred_on": (today - timedelta(days=30)).isoformat(),
    }, format="json")
    assert opening.status_code == 201, opening.data
    complete_intake(owner_client, baraka, [(variant(tenant), 3, "1000")])
    complete_intake(owner_client, baraka, [(variant(tenant, product__category__currency="USD"), 2, "15.50")],
                    payment_due_on=(today - timedelta(days=1)).isoformat())
    assert pay(owner_client, baraka, "20000", method="bank").status_code == 201
    assert pay(owner_client, sharq, "5000").status_code == 201
    other = TenantFactory()
    Supplier.objects.create(tenant=other, name="Begona ta’minotchi")
    return baraka, sharq


def workbook(response):
    assert response.status_code == 200, getattr(response, "data", "")
    assert response["Content-Type"] == XLSX_MIME
    return load_workbook(io.BytesIO(response.content))


def lines(book):
    header, rows = table(book.active)
    return [dict(zip(header, row, strict=True)) for row in rows]


def money(line):
    return (line["Ta’minotchi"], line["Valyuta"], line["Davr boshida"], line["Qarz oshdi"], line["Qarz kamaydi"],
            line["Davr oxirida"], line["Holat"])


def test_whole_history_lists_every_card_with_balances_overdue_and_totals(owner_client, tenant, suppliers):
    response = owner_client.get(EXPORT)
    book = workbook(response)

    assert "ilbi-taminotchilar-hisob-kitobi.xlsx" in response["Content-Disposition"]
    sheet = book.active
    assert sheet["A1"].value == "Ta’minotchilar bilan hisob-kitob"
    assert sheet["A2"].value == f"{tenant.name} · Davr: Boshidan bugungacha"
    rows = lines(book)
    assert [money(line) for line in rows] == [
        ("Baraka Savdo", "UZS", 0, 53000, 20000, 33000, "Qarzimiz bor"),
        ("Baraka Savdo", "USD", 0, 31, 0, 31, "Qarzimiz bor"),
        ("Sharq Ulgurji", "UZS", 0, 0, 5000, -5000, "Avansimiz bor"),
    ]
    som, dollars, ahead = rows
    assert (som["Yuridik nomi"], som["STIR"], som["Telefon"], som["Karta"]) == (
        "“Baraka Savdo” MChJ", "301234567", "+998901234567", "Faol")
    assert som["Oxirgi to‘lov"].date() == timezone.localdate() and dollars["Oxirgi to‘lov"] is None
    assert (som["Muddati o‘tgan qarz"], dollars["Muddati o‘tgan qarz"]) == (None, 31)
    assert ahead["Oxirgi to‘lov"].date() == timezone.localdate()
    totals = footer(sheet)
    assert totals["Jami · UZS"][5:9] == (0, 53000, 25000, 28000)
    assert totals["Jami · USD"][5:11] == (0, 31, 0, 31, None, 31)
    report = {row[0]: row[1:] for row in book["Hisobot"].values if row[0] is not None}
    assert report["Kartalar"][0] == "Faol" and report["Ta’minotchilar soni"][0] == "2 ta"
    assert report["Qarzimiz bor"][0] == 2 and report["Avansimiz bor"][0] == 1


def test_days_give_the_opening_turnover_and_closing_of_that_period(owner_client, suppliers):
    today = timezone.localdate().isoformat()
    book = workbook(owner_client.get(EXPORT, {"date_from": today, "date_to": today}))
    assert [money(line) for line in lines(book)] == [
        ("Baraka Savdo", "UZS", 50000, 3000, 20000, 33000, "Qarzimiz bor"),
        ("Baraka Savdo", "USD", 0, 31, 0, 31, "Qarzimiz bor"),
        ("Sharq Ulgurji", "UZS", 0, 0, 5000, -5000, "Avansimiz bor"),
    ]
    assert book.active["A2"].value.endswith(f"Davr: {timezone.localdate():%d.%m.%Y}")

    month_ago = (timezone.localdate() - timedelta(days=30)).isoformat()
    before = workbook(owner_client.get(EXPORT, {"date_to": month_ago, "search": "baraka"}))
    assert [money(line) for line in lines(before)][0] == ("Baraka Savdo", "UZS", 0, 50000, 0, 50000, "Qarzimiz bor")


def test_file_follows_the_list_filters(owner_client, suppliers):
    def names(**params):
        listed = owner_client.get(SUPPLIERS, params)
        assert listed.status_code == 200, listed.data
        rows = lines(workbook(owner_client.get(EXPORT, params)))
        assert sorted({row["Ta’minotchi"] for row in rows}) == sorted(card["name"] for card in listed.data)
        return [(row["Ta’minotchi"], row["Valyuta"], row["Karta"]) for row in rows]

    assert names(balance="owed") == [("Baraka Savdo", "UZS", "Faol"), ("Baraka Savdo", "USD", "Faol")]
    assert names(balance="advance") == [("Sharq Ulgurji", "UZS", "Faol")]
    assert names(search="sharq") == [("Sharq Ulgurji", "UZS", "Faol")]
    assert names(active="false") == [("Arxiv Ta’minot", "UZS", "Arxivlangan")]
    assert len(names(active="all")) == 4
    archived = lines(workbook(owner_client.get(EXPORT, {"active": "false"})))[0]
    assert money(archived) == ("Arxiv Ta’minot", "UZS", 0, 0, 0, 0, "Hisob toza")


@pytest.mark.parametrize("params, field", [
    ({"date_from": "2026-12-05", "date_to": "2026-12-01"}, "date_to"),
    ({"date_from": "05.12.2026"}, "date_from"),
    ({"balance": "late"}, "balance"),
])
def test_unreadable_filters_are_refused(owner_client, params, field):
    response = owner_client.get(EXPORT, params)
    assert response.status_code == 400 and field in response.data, response.data
