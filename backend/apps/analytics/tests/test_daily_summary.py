"""F-27 day-by-day summary: each column on its day, the dashboard's figures, access, Excel, desktop."""
import io
import random
from datetime import datetime, time, timedelta
from decimal import Decimal as D

import pytest
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.analytics.services.analytics_service import AnalyticsService
from apps.analytics.services.daily_summary_service import LABELS, MAX_DAYS, DailySummaryError, DailySummaryService, parse_period
from apps.cashbox.models import CashExpense
from apps.cashbox.services.cashbox_service import CashboxService
from apps.desktop_sync.protocol import allowed
from apps.inventory.models import StockMovement, Supplier
from apps.inventory.services.stock_service import StockService
from apps.inventory.services.supplier_ledger_service import SupplierLedgerService
from apps.permissions.models import Permission
from apps.sales.models import DebtPayment, Sale, SaleItem
from tests.excel import footer, table
from tests.factories import (
    CategoryFactory, CounterpartyFactory, EmployeeFactory, ProductFactory, ProductVariantFactory, StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

URL = "/api/v1/analytics/daily-summary/"
EXPORT = "/api/v1/analytics/daily-summary/export/"
COUNTED = [
    Sale.STATUS_COMPLETED, Sale.STATUS_PARTIALLY_VOIDED, Sale.STATUS_B2B_ACCEPTED,
    Sale.STATUS_B2B_PARTIALLY_ACCEPTED, Sale.STATUS_B2B_PENDING, Sale.STATUS_B2B_RETURN_PENDING,
]
_receipt = iter(range(1, 10**6))


def local(day, clock=time(12, 0)):
    return timezone.make_aware(datetime.combine(day, clock))


def goods(tenant, currency="UZS", name="Sut"):
    category = CategoryFactory(tenant=tenant, currency=currency)
    return ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=category, name=name))


def sell(tenant, seller, when, lines, *, payment=Sale.PAYMENT_CASH, currency="UZS", status=Sale.STATUS_COMPLETED, b2b_target=None):
    """lines: (variant, quantity, total, cost) plus optional net, voided and accepted quantities."""
    sale = Sale.objects.create(
        tenant=tenant, sold_by=seller, receipt_number=f"KUN-{next(_receipt)}", payment_type=payment, currency=currency,
        status=status, total_amount=D("0"), b2b_target_tenant=b2b_target,
    )
    Sale.objects.filter(pk=sale.pk).update(created_at=when)
    for variant, quantity, total, cost, *rest in lines:
        net, voided, accepted = (list(rest) + [None, "0", "0"][len(rest):])[:3]
        SaleItem.objects.create(
            tenant=tenant, sale=sale, product_variant=variant, quantity=D(quantity), unit_price=D("1"),
            total_price=D(total), cost_price=D(cost), net_amount=None if net is None else D(net),
            voided_quantity=D(voided), b2b_accepted_quantity=D(accepted),
        )
    return sale


def moved_to(row, when, field="created_at"):
    type(row).objects.filter(pk=row.pk).update(**{field: when})
    return row


def staff_with(tenant, *codes):
    user = StaffFactory(first_name="Menejer", last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


def client_for(user, tenant=None):
    client = APIClient()
    client.force_authenticate(user)
    if tenant is not None:
        client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def report(tenant, start, end, currency="UZS"):
    built = DailySummaryService.build(tenant=tenant, start=start, end=end, currency=currency)
    return built, {row["date"]: row for row in built["days"]}


def test_each_column_lands_on_its_own_day(tenant, owner):
    today = timezone.localdate()
    quiet, first, second = today - timedelta(days=2), today - timedelta(days=1), today
    milk, dollar_goods = goods(tenant), goods(tenant, "USD", "Telefon")

    # Intake: 10 at 1 000 on the first day, 5 at 1 500 on the second (the last cost becomes 1 500).
    moved_to(StockService.intake(tenant=tenant, product_variant=milk, quantity=D("10"), cost_price=D("1000"), created_by=owner), local(first, time(9)))
    moved_to(StockService.intake(tenant=tenant, product_variant=milk, quantity=D("5"), cost_price=D("1500"), created_by=owner), local(second, time(9)))
    # Goods that left without a sale cost their batch (the first, at 1 000), not the last price.
    moved_to(StockService.write_off(tenant=tenant, product_variant=milk, quantity=D("2"), created_by=owner), local(second, time(10)))
    moved_to(StockService.supplier_return(tenant=tenant, product_variant=milk, quantity=D("1"), created_by=owner), local(second, time(10)))
    # A write-off older than batches counts at the last intake price.
    legacy = StockMovement.objects.create(
        tenant=tenant, product_variant=milk, type=StockMovement.TYPE_ISROFGARCHILIK, direction="out",
        quantity=D("1"), created_by=owner,
    )
    moved_to(legacy, local(second, time(11)))

    # Sales on the first day: cash, card (with VAT), debt with one unit returned later.
    sell(tenant, owner, local(first), [(milk, "2", "3000", "1000")])
    sell(tenant, owner, local(first), [(milk, "1", "2500", "1000", "2232.14")], payment=Sale.PAYMENT_CARD)
    sell(tenant, owner, local(first), [(milk, "3", "9000", "1000", None, "1")], payment=Sale.PAYMENT_DEBT, status=Sale.STATUS_PARTIALLY_VOIDED)
    # A sale returned in full: not a receipt any more, all of it under "Qaytarildi".
    sell(tenant, owner, local(first), [(milk, "1", "4000", "1000", None, "1")], status=Sale.STATUS_VOIDED)
    # Other currency and other shops stay out.
    sell(tenant, owner, local(first), [(dollar_goods, "1", "100", "80")], currency="USD")
    other = TenantFactory()
    sell(other, owner, local(first), [(goods(other), "1", "777000", "1")])

    customer = CounterpartyFactory(tenant=tenant)
    for amount, currency, correction in (("5000", "UZS", False), ("999", "UZS", True), ("10", "USD", False)):
        payment = DebtPayment.objects.create(
            tenant=tenant, counterparty=customer, amount=D(amount), currency=currency, recorded_by=owner, is_correction=correction,
        )
        moved_to(payment, local(second, time(15)), "paid_at")

    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("700"), category="Ijara", date=second)
    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("5"), currency="USD", category="Ijara", date=second)
    supplier = Supplier.objects.create(tenant=tenant, name="Sut zavodi")
    paid_in_cash = SupplierLedgerService.pay(supplier, actor=owner, amount="4000", currency="UZS", method="cash")
    paid_by_bank = SupplierLedgerService.pay(supplier, actor=owner, amount="2000", currency="UZS", method="bank")
    refund = SupplierLedgerService.pay(supplier, actor=owner, amount="500", currency="UZS", method="cash", direction="refund")
    for entry in (paid_in_cash, paid_by_bank, refund):
        moved_to(entry, local(second, time(16)), "occurred_at")
    CashExpense.objects.filter(pk=paid_in_cash.cash_expense_id).update(date=second)

    built, days = report(tenant, quiet, second)
    assert [row["date"] for row in built["days"]] == [quiet, first, second]
    assert days[quiet] == DailySummaryService.empty_row(quiet)

    day = days[first]
    assert day["receipts"] == 3
    assert day["intake"] == D("10000.00")
    assert day["sales"] == D("3000.00") + D("2500.00") + D("6000.00")
    assert (day["cash"], day["card"], day["debt"]) == (D("3000.00"), D("2500.00"), D("6000.00"))
    assert day["returned"] == D("3000.00") + D("4000.00")
    assert day["gross_profit"] == D("1000.00") + D("1232.14") + D("4000.00")
    assert day["net_profit"] == day["gross_profit"]

    day = days[second]
    assert day["receipts"] == 0
    assert day["intake"] == D("7500.00")
    assert day["write_offs"] == D("2000.00") + D("1500.00")
    assert day["supplier_returns"] == D("1000.00")
    assert day["debt_collected"] == D("5000.00")
    assert day["expenses"] == D("700.00")
    assert day["supplier_paid"] == D("4000.00") + D("2000.00") - D("500.00")
    assert day["net_profit"] == -D("700.00") - D("3500.00")

    totals = built["totals"]
    assert "date" not in totals
    assert totals["receipts"] == 3
    assert totals["sales"] == D("11500.00")
    assert totals["net_profit"] == D("6232.14") - D("4200.00")

    dollars = report(tenant, quiet, second, "USD")[1]
    assert dollars[first]["sales"] == D("100.00") and dollars[first]["receipts"] == 1
    assert dollars[second]["debt_collected"] == D("10.00") and dollars[second]["expenses"] == D("5.00")
    assert dollars[second]["intake"] == D("0.00")


def test_sales_columns_equal_the_dashboard_day_by_day(tenant, owner):
    rng = random.Random(20261206)  # noqa: S311 -- a fixed seed for repeatable test data, not a secret
    today = timezone.localdate()
    variants = [goods(tenant, "UZS" if index % 2 else "USD", f"Tovar {index}") for index in range(6)]
    buyer, customer = TenantFactory(), CounterpartyFactory(tenant=tenant)
    for _ in range(70):
        status = rng.choice(COUNTED * 3 + [Sale.STATUS_VOIDED, Sale.STATUS_B2B_REJECTED])
        is_b2b = status.startswith("b2b_")
        currency = rng.choice(["UZS", "USD"])
        picked = rng.sample([variant for variant in variants if variant.product.category.currency == currency], 2)
        lines = []
        for variant in picked:
            quantity = rng.choice([D("1"), D("3"), D("0.500"), D("1.250")])
            total = (quantity * D(rng.choice(["999.99", "12345.67", "7.01"]))).quantize(D("0.01"))
            net = rng.choice([None, (total * D("0.88")).quantize(D("0.01"))])
            voided = D("0") if is_b2b else rng.choice([D("0"), quantity, (quantity / 3).quantize(D("0.001"))])
            accepted = rng.choice([quantity, (quantity / 3).quantize(D("0.001")), D("0")]) if is_b2b else D("0")
            lines.append((variant, quantity, total, rng.choice(["0", "500.25"]), net, voided, accepted))
        sell(
            tenant, owner, local(today - timedelta(days=rng.randrange(0, 7)), time(rng.randrange(24), rng.randrange(60))),
            lines, payment=rng.choice([Sale.PAYMENT_CASH, Sale.PAYMENT_CARD, Sale.PAYMENT_DEBT]),
            currency=currency, status=status, b2b_target=buyer if is_b2b else None,
        )
    for _ in range(10):
        payment = DebtPayment.objects.create(
            tenant=tenant, counterparty=customer, amount=D(rng.randrange(1, 90000)) / 100, recorded_by=owner,
            currency=rng.choice(["UZS", "USD"]), is_correction=rng.random() < 0.2,
        )
        moved_to(payment, local(today - timedelta(days=rng.randrange(0, 7)), time(rng.randrange(24), 30)), "paid_at")

    chart = {row["date"]: row for row in AnalyticsService.get_dashboard_summary(tenant=tenant, period="this_week")["sales_chart"]}
    start = today - timedelta(days=6)
    reports = {currency: report(tenant, start, today, currency)[1] for currency in ("UZS", "USD")}
    for day in (start + timedelta(days=offset) for offset in range(7)):
        expected = chart[day.isoformat()]
        assert reports["UZS"][day]["receipts"] + reports["USD"][day]["receipts"] == expected["sales_count"]
        for currency, row in ((currency, reports[currency][day]) for currency in ("UZS", "USD")):
            code = currency.lower()
            assert f"{row['sales']:.2f}" == expected[f"total_sales_{code}"]
            assert f"{row['gross_profit']:.2f}" == expected[f"profit_{code}"]
            assert f"{row['debt']:.2f}" == expected[f"debt_sales_{code}"]
            assert abs(row["cash"] + row["card"] + row["debt"] - row["sales"]) <= D("0.02")
            # The dashboard's money in: cash and card sales plus collected debt (each rounded here once).
            assert abs(row["cash"] + row["card"] + row["debt_collected"] - D(expected[f"revenue_{code}"])) <= D("0.02")


def test_the_period_is_checked():
    today = timezone.localdate()
    assert parse_period(None, None) == (today.replace(day=1), today)
    assert parse_period("2026-11-01", "2026-11-30") == (today.replace(year=2026, month=11, day=1), today.replace(year=2026, month=11, day=30))
    assert parse_period(None, "2026-02-14")[0] == today.replace(year=2026, month=2, day=1)
    end = today
    start = end - timedelta(days=MAX_DAYS - 1)
    assert parse_period(start.isoformat(), end.isoformat()) == (start, end)
    for date_from, date_to in (
        ("2026-12-07", "2026-12-06"), ((start - timedelta(days=1)).isoformat(), end.isoformat()), ("06.12.2026", None),
        ("20261201", "2026-12-06"), ("1999-12-01", "1999-12-31"), ("2026-12-01", "2101-01-01"), ("2026-02-30", None),
    ):
        with pytest.raises(DailySummaryError):
            parse_period(date_from, date_to)


def test_the_screen_gets_plain_strings_and_the_notes(tenant, owner):
    today = timezone.localdate()
    sell(tenant, owner, local(today, time(0, 30)), [(goods(tenant), "1.5", "4500.50", "1000")])
    response = client_for(owner, tenant).get(URL, {"date_from": today.isoformat(), "date_to": today.isoformat()})
    assert response.status_code == 200, response.data
    body = response.json()
    assert (body["currency"], body["date_from"], body["date_to"]) == ("UZS", today.isoformat(), today.isoformat())
    assert body["days"] == [{
        "date": today.isoformat(), "receipts": 1, "intake": "0.00", "supplier_returns": "0.00", "supplier_paid": "0.00",
        "sales": "4500.50", "returned": "0.00", "cash": "4500.50", "card": "0.00", "debt": "0.00", "bonus": "0.00",
        "debt_collected": "0.00",
        "discount": "0.00", "promotion": "0.00", "gross_profit": "3000.50", "expenses": "0.00", "salaries": "0.00",
        "write_offs": "0.00",
        "net_profit": "3000.50",
    }]
    assert body["totals"]["sales"] == "4500.50" and "date" not in body["totals"]
    assert [column["key"] for column in body["columns"]] == list(LABELS)
    assert {note["label"] for note in body["notes"]} >= {"Savdo", "Sof foyda", "Xarajat"}

    assert client_for(owner, tenant).get(URL, {"currency": "usd"}).json()["currency"] == "USD"
    for params in ({"currency": "EUR"}, {"date_from": "2026-13-01"}, {"date_from": "2026-12-06", "date_to": "2026-12-01"}):
        refused = client_for(owner, tenant).get(URL, params)
        assert refused.status_code == 400 and refused.json()["detail"], params
    assert client_for(owner, tenant).get(EXPORT, {"currency": "EUR"}).status_code == 400


def test_only_people_who_see_costs_and_the_dashboard_open_it(tenant, platform_admin):
    assert client_for(staff_with(tenant, "analytics.view_dashboard", "catalog.view_cost_price"), tenant).get(URL).status_code == 200
    without_costs = client_for(staff_with(tenant, "analytics.view_dashboard"), tenant).get(URL)
    assert without_costs.status_code == 403 and "tannarx" in without_costs.json()["detail"]
    assert client_for(staff_with(tenant, "catalog.view_cost_price"), tenant).get(URL).status_code == 403
    assert client_for(staff_with(tenant), tenant).get(EXPORT).status_code == 403
    assert client_for(platform_admin).get(URL).status_code == 403
    assert APIClient().get(URL).status_code == 401


def test_excel_has_every_day_and_the_totals_on_the_summary(tenant, owner):
    today = timezone.localdate()
    start = today - timedelta(days=2)
    milk = goods(tenant)
    sell(tenant, owner, local(start), [(milk, "2", "3000", "1000")])
    sell(tenant, owner, local(today), [(milk, "1", "1500", "1000")], payment=Sale.PAYMENT_CARD)
    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("250"), category="Svet", date=today)

    response = client_for(owner, tenant).get(EXPORT, {"date_from": start.isoformat(), "date_to": today.isoformat()})
    assert response.status_code == 200
    assert response["Content-Type"].startswith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    assert f"ilbi-kunlik-hisobot-{start.isoformat()}-{today.isoformat()}-UZS.xlsx" in response["Content-Disposition"]
    workbook = load_workbook(io.BytesIO(b"".join(response.streaming_content) if response.streaming else response.content))
    sheet = workbook["Kunma-kun hisobot"]
    assert sheet["A1"].value == "Kunma-kun umumiy hisobot (UZS)"
    assert sheet["A2"].value == f"{tenant.name} · Davr: {start:%d.%m.%Y} – {today:%d.%m.%Y} · Valyuta: UZS"
    header, days = table(sheet)
    assert list(header) == list(LABELS.values())
    assert [row[0].date() for row in days] == [start, start + timedelta(days=1), today]
    savdo, xarajat, sof, cheklar = (list(LABELS).index(key) for key in ("sales", "expenses", "net_profit", "receipts"))
    assert [row[savdo] for row in days] == [3000, 0, 1500]
    assert days[2][xarajat] == 250 and days[2][sof] == 500 - 250
    # One totals line under the days: money and the receipt count side by side.
    totals = footer(sheet)
    assert list(totals) == ["Jami"]
    assert totals["Jami"][savdo] == 4500 and totals["Jami"][sof] == 1250 and totals["Jami"][cheklar] == 2

    summary = {row[0]: row[1] for row in workbook["Hisobot"].iter_rows(values_only=True)}
    assert summary["Savdo · UZS"] == 4500
    assert summary["Xarajat · UZS"] == 250
    assert summary["Sof foyda · UZS"] == 1000 + 500 - 250
    assert summary["Cheklar · Jami"] == 2
    assert summary["Davr"] == f"{start:%d.%m.%Y} – {today:%d.%m.%Y}"
    assert "Sof foyda" in summary and "Qatorlar soni" in summary


def test_the_desktop_forwards_it_to_the_server():
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    for path in ("analytics/daily-summary/", "analytics/daily-summary/export/"):
        assert path.startswith(LIVE_ONLY_PREFIXES)
        assert not allowed("POST", path)
    assert not "analytics/dashboard/".startswith(LIVE_ONLY_PREFIXES)
