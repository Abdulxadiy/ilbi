"""Warehouse analysis: stock norms, reorder, stock on a date, ABC, out-of-stock days, frozen money, unsold."""
import io
from datetime import date, datetime, time, timedelta
from decimal import Decimal as D

import pytest
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.analytics.services.stock_analysis_service import (
    StockAnalysisError,
    StockAnalysisService,
    _estimate,
    assign_classes,
    day_closings,
    plan_numbers,
    stability,
    stock_days,
)
from apps.core.models import AuditLog
from apps.inventory.models import (
    Stock,
    StockBatch,
    StockMovement,
    StockNorm,
    StockPlanningSettings,
    Supplier,
    WarehouseDocument,
    WarehouseDocumentLine,
)
from apps.inventory.services.deficit_service import DeficitService
from apps.inventory.services.stock_norm_service import StockNormError, StockNormService
from apps.permissions.models import Permission
from apps.sales.models import Sale, SaleItem
from tests.excel import footer, table
from tests.factories import CategoryFactory, EmployeeFactory, ProductFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

TODAY = date(2026, 12, 7)
_receipt = iter(range(1, 10**6))


def day(offset, clock=time(12, 0), base=TODAY):
    """A moment ``offset`` days before ``base`` (local time)."""
    return timezone.make_aware(datetime.combine(base - timedelta(days=offset), clock))


def goods(tenant, name="Sut", *, unit="dona", currency="UZS", created=40, base=TODAY, category=None, price="12000"):
    category = category or CategoryFactory(tenant=tenant, currency=currency)
    variant = ProductVariantFactory(
        tenant=tenant, product=ProductFactory(tenant=tenant, category=category, name=name), unit=unit,
        price_recommended=D(price),
    )
    type(variant).objects.filter(pk=variant.pk).update(created_at=day(created, time(8, 0), base))
    variant.refresh_from_db()
    return variant


def move(variant, kind, quantity, when, *, cost=None, supplier=""):
    """A stock movement on a moment, with the stock row kept equal to the sum of movements."""
    direction = {
        StockMovement.TYPE_KIRIM: "in", StockMovement.TYPE_MIJOZ_QAYTARDI: "in", StockMovement.TYPE_SALE_RESTORE: "in",
        StockMovement.TYPE_TENANT_TRANSFER_IN: "in", StockMovement.TYPE_TENANT_TRANSFER_RETURN_IN: "in",
    }.get(kind, "out")
    if kind == StockMovement.TYPE_TUZATISH and D(quantity) < 0:
        quantity = -D(quantity)
    elif kind == StockMovement.TYPE_TUZATISH:
        direction = "in"
    movement = StockMovement.objects.create(
        tenant=variant.tenant, product_variant=variant, type=kind, direction=direction, quantity=D(quantity),
        cost_price=None if cost is None else D(cost), supplier=supplier, created_by=variant.tenant.owner,
    )
    StockMovement.objects.filter(pk=movement.pk).update(created_at=when)
    stock, _ = Stock.objects.get_or_create(tenant=variant.tenant, product_variant=variant)
    stock.quantity += D(quantity) if direction == "in" else -D(quantity)
    if kind == StockMovement.TYPE_KIRIM and cost is not None:
        stock.last_cost_price = D(cost)
    stock.save()
    return movement


def sell(variant, quantity, when, *, total=None, cost="8000", voided="0", status=Sale.STATUS_COMPLETED, stock=True):
    """A sale line (and, unless told otherwise, its stock movement)."""
    tenant = variant.tenant
    quantity = D(quantity)
    total = D(total) if total is not None else quantity * D("10000")
    sale = Sale.objects.create(
        tenant=tenant, sold_by=tenant.owner, receipt_number=f"OMB-{next(_receipt)}", payment_type=Sale.PAYMENT_CASH,
        currency=variant.product.category.currency, status=status, total_amount=total,
    )
    Sale.objects.filter(pk=sale.pk).update(created_at=when)
    SaleItem.objects.create(
        tenant=tenant, sale=sale, product_variant=variant, quantity=quantity, unit_price=total / quantity,
        total_price=total, cost_price=D(cost), voided_quantity=D(voided),
    )
    if stock:
        move(variant, StockMovement.TYPE_SOTUV, quantity, when)
    return sale


def staff_with(tenant, *codes):
    user = StaffFactory(first_name="Omborchi", last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def by_id(report):
    return {row["product_variant_id"]: row for row in report["rows"]}


# ---------------------------------------------------------------- pure formulas


class TestFormulas:
    def test_estimates_are_whole_som_or_cents(self):
        assert _estimate(D("240952.5"), "UZS") == D("240953.00")
        assert _estimate(D("12.345"), "USD") == D("12.35")
        assert _estimate(None, "UZS") == D("0.00")

    def test_closings_walk_back_from_today(self):
        nets = {date(2026, 12, 3): D("10"), date(2026, 12, 5): D("-4"), date(2026, 12, 7): D("-1")}
        opening, closings = day_closings(D("5"), nets, date(2026, 12, 2), date(2026, 12, 6))
        # 2nd 0, 3rd 10, 4th 10, 5th 6, 6th 6 (the 7th's sale is after the end).
        assert opening == D("0")
        assert closings == [D("0"), D("10"), D("10"), D("6"), D("6")]

    def test_a_day_is_out_only_when_empty_all_day(self):
        nets = {date(2026, 12, 3): D("0")}  # came in and sold out the same day
        in_stock, out = stock_days(D("0"), nets, date(2026, 12, 1), date(2026, 12, 4), date(2026, 1, 1))
        assert (in_stock, out) == (1, 3)

    def test_days_before_the_product_existed_do_not_count(self):
        in_stock, out = stock_days(D("0"), {}, date(2026, 12, 1), date(2026, 12, 10), date(2026, 12, 8))
        assert (in_stock, out) == (0, 3)

    def test_plan_numbers(self):
        numbers = plan_numbers(sold=D("24"), in_stock_days=20, minimum=None, lead_days=3, cover_days=7, stock=D("6"), unit="dona")
        assert numbers == {"average": D("1.200"), "norm": D("12.000"), "order": D("6.000"), "days_left": D("5.0")}
        # A minimum above the norm lifts it; pieces are whole, kilograms are not.
        assert plan_numbers(sold=D("24"), in_stock_days=20, minimum=D("15"), lead_days=3, cover_days=7, stock=D("6"), unit="dona")["order"] == D("9")
        kilo = plan_numbers(sold=D("7"), in_stock_days=20, minimum=None, lead_days=3, cover_days=7, stock=D("1.2"), unit="kg")
        assert kilo["order"] == D("2.300")  # 0.35 × 10 = 3.5 − 1.2
        pieces = plan_numbers(sold=D("7"), in_stock_days=20, minimum=None, lead_days=3, cover_days=7, stock=D("1"), unit="dona")
        assert pieces["order"] == D("3")  # 2.5 rounded up
        assert plan_numbers(sold=D("0"), in_stock_days=0, minimum=None, lead_days=3, cover_days=7, stock=D("1"), unit="dona")["days_left"] is None

    def test_abc_classes_keep_the_crossing_product_in_the_upper_class(self):
        rows = [{"name": name, "revenue": D(value)} for name, value in (("a", 500), ("b", 300), ("c", 150), ("d", 50), ("e", -20))]
        assign_classes(rows, "revenue")
        assert [row["class_revenue"] for row in rows] == ["A", "A", "B", "C", "C"]
        assert rows[0]["share_revenue"] == D("0.5000")
        assert rows[4]["share_revenue"] is None

    def test_stability(self):
        assert stability([D("10"), D("10"), D("10")])["class"] == "X"
        assert stability([D("10"), D("13"), D("8")])["class"] == "X"
        assert stability([D("4"), D("10"), D("16")])["class"] == "Y"
        assert stability([D("0"), D("0"), D("30")])["class"] == "Z"
        assert stability([D("9")])["class"] == "new"


# ---------------------------------------------------------------- shortage list with minimums


class TestShortageWithMinimums:
    def test_minimum_replaces_the_general_rule(self, tenant):
        quiet = goods(tenant, "Kamdan-kam")
        move(quiet, StockMovement.TYPE_KIRIM, 8, day(5, base=timezone.localdate()), cost="100")
        busy = goods(tenant, "Talabgir")
        move(busy, StockMovement.TYPE_KIRIM, 24, day(10, base=timezone.localdate()), cost="100")
        sell(busy, 20, day(3, base=timezone.localdate()))
        StockNormService.set_norm(tenant, quiet.pk, actor=tenant.owner, min_quantity=D("8"))
        StockNormService.set_norm(tenant, busy.pk, actor=tenant.owner, min_quantity=D("2"))

        short = {row["product_variant_id"]: row for row in DeficitService.get_deficit_variants(tenant)}
        # Never sold, but at its minimum: short. Sold 20 with 4 left, but its own minimum is 2: fine.
        assert set(short) == {quiet.pk}
        assert short[quiet.pk]["rule"] == "minimum"
        assert short[quiet.pk]["min_quantity"] == 8.0
        assert "Minimal qoldiqdan kam" in short[quiet.pk]["status_label"]

        move(quiet, StockMovement.TYPE_KIRIM, 1, day(0, base=timezone.localdate()), cost="100")
        assert DeficitService.get_deficit_variants(tenant) == []

        StockNormService.set_norm(tenant, busy.pk, actor=tenant.owner, min_quantity=None)
        assert [row["rule"] for row in DeficitService.get_deficit_variants(tenant)] == ["general"]

    def test_telegram_names_the_minimum(self, tenant):
        variant = goods(tenant, "Guruch", unit="kg")
        move(variant, StockMovement.TYPE_KIRIM, D("2.5"), day(1, base=timezone.localdate()), cost="100")
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=D("5"))
        text = DeficitService.format_telegram_deficit_report(tenant, DeficitService.get_deficit_variants(tenant))
        assert "Minimal qoldiq: <code>5 kg</code>" in text
        assert "2.5 kg</b> qolgan" in text

    def test_norms_are_audited_and_checked(self, tenant):
        variant = goods(tenant, "Non")
        with pytest.raises(StockNormError):
            StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=D("2.5"))
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=D("6"), lead_days=2)
        log = AuditLog.objects.filter(action="stock_norm_update").latest("pk")
        assert "Non: minimal qoldiq yo‘q → 6 dona; yetkazib berish umumiy → 2 kun" == log.description
        # Clearing both fields removes the row.
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=None, lead_days=None)
        assert not StockNorm.objects.filter(product_variant=variant).exists()
        # Nothing changed, nothing logged.
        count = AuditLog.objects.filter(action="stock_norm_update").count()
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=None)
        assert AuditLog.objects.filter(action="stock_norm_update").count() == count


# ---------------------------------------------------------------- reorder


@pytest.fixture
def shelf(tenant):
    """A product that was out of stock for 10 of the last 30 days, sold 24 and has 6 left."""
    variant = goods(tenant, "Qatiq", created=31)
    move(variant, StockMovement.TYPE_KIRIM, 20, day(30, time(9, 0)), cost="7000", supplier="Alfa savdo")
    sell(variant, 20, day(21))
    move(variant, StockMovement.TYPE_KIRIM, 10, day(10, time(9, 0)), cost="7500", supplier="Alfa savdo")
    sell(variant, 4, day(5), total="40000", cost="7500")
    return variant


class TestReorder:
    def test_average_leaves_out_empty_days(self, tenant, shelf):
        report = StockAnalysisService.reorder(tenant, today=TODAY)
        row = by_id(report)[shelf.pk]
        assert row["sold"] == D("24.000")
        assert row["in_stock_days"] == 20
        assert row["average"] == D("1.200")
        assert row["norm"] == D("12.000")
        assert row["order"] == D("6.000")
        assert row["days_left"] == D("5.0")
        assert row["state"] == "order"
        assert row["supplier"] == "Alfa savdo"
        assert row["unit_cost"] == D("7500.00")
        assert row["order_sum"] == D("45000.00")
        # Profit per piece over the 30 days: (200000 − 160000 + 40000 − 30000) ÷ 24.
        assert row["daily_profit"] == D("2500.00")
        assert report["rule"] == {
            "history_days": 30, "lead_days": 3, "cover_days": 7,
            "history_from": "2026-11-07", "history_to": "2026-12-06",
        }

    def test_minimum_and_own_delivery_days(self, tenant, shelf):
        StockNormService.set_norm(tenant, shelf.pk, actor=tenant.owner, min_quantity=D("15"))
        assert by_id(StockAnalysisService.reorder(tenant, today=TODAY))[shelf.pk]["order"] == D("9")
        StockNormService.set_norm(tenant, shelf.pk, actor=tenant.owner, min_quantity=None, lead_days=10)
        row = by_id(StockAnalysisService.reorder(tenant, today=TODAY))[shelf.pk]
        assert row["norm"] == D("20.400")
        assert row["order"] == D("15")
        assert row["state"] == "urgent"  # 5 days left, delivery takes 10

    def test_shop_settings_change_the_window_and_cover(self, tenant, shelf):
        StockNormService.update_settings(tenant, actor=tenant.owner, history_days=10, cover_days=14)
        row = by_id(StockAnalysisService.reorder(tenant, today=TODAY))[shelf.pk]
        # Last 10 days: 4 sold over 10 days on the shelf.
        assert (row["sold"], row["in_stock_days"], row["average"]) == (D("4.000"), 10, D("0.400"))
        assert row["norm"] == D("6.800")
        assert row["order"] == D("1")
        log = AuditLog.objects.get(action="stock_planning_settings")
        assert "o‘rtacha sotuv hisoblanadigan kunlar: 30 → 10" in log.description

    def test_rows_groups_and_filters(self, tenant, shelf):
        never_sold = goods(tenant, "Yangi tovar")
        move(never_sold, StockMovement.TYPE_KIRIM, 2, day(3), cost="1000", supplier="Beta")
        StockNormService.set_norm(tenant, never_sold.pk, actor=tenant.owner, min_quantity=D("5"))
        plenty = goods(tenant, "Ko‘p qolgan")
        move(plenty, StockMovement.TYPE_KIRIM, 500, day(20), cost="10")
        sell(plenty, 3, day(4))
        dollars = goods(tenant, "Import", currency="USD")
        move(dollars, StockMovement.TYPE_KIRIM, 1, day(20), cost="10")
        sell(dollars, 1, day(4), total="15")
        archived = goods(tenant, "Arxiv")
        move(archived, StockMovement.TYPE_KIRIM, 1, day(20), cost="10")
        sell(archived, 1, day(4))
        archived.product.is_active = False
        archived.product.save()
        Supplier.objects.create(tenant=tenant, name="ALFA SAVDO")

        report = StockAnalysisService.reorder(tenant, today=TODAY)
        rows = by_id(report)
        assert set(rows) == {shelf.pk, never_sold.pk}
        assert rows[never_sold.pk]["order"] == D("3")
        assert rows[never_sold.pk]["days_left"] is None
        groups = {group["supplier"]: group for group in report["groups"]}
        assert groups["Alfa savdo"]["supplier_id"] == Supplier.objects.get(name="ALFA SAVDO").pk
        assert groups["Alfa savdo"]["order_sum"] == D("45000.00")
        assert groups["Beta"]["supplier_id"] is None
        assert report["totals"]["order_sum"] == D("48000.00")

        everything = by_id(StockAnalysisService.reorder(tenant, today=TODAY, show_all=True))
        assert everything[plenty.pk]["state"] == "enough"
        assert set(by_id(StockAnalysisService.reorder(tenant, today=TODAY, supplier="beta"))) == {never_sold.pk}
        assert set(by_id(StockAnalysisService.reorder(tenant, today=TODAY, currency="USD"))) == {dollars.pk}
        assert set(by_id(StockAnalysisService.reorder(tenant, today=TODAY, search="qatiq"))) == {shelf.pk}

    def test_kilograms_are_ordered_in_grams(self, tenant):
        rice = goods(tenant, "Guruch", unit="kg", created=60)
        move(rice, StockMovement.TYPE_KIRIM, D("20"), day(40), cost="9000")
        sell(rice, D("7"), day(15), total="84000", cost="9000")
        # 7 kg over 30 days on the shelf: 0.233 a day; norm 2.33 kg; 13 kg left: nothing to order.
        assert rice.pk not in by_id(StockAnalysisService.reorder(tenant, today=TODAY))
        row = by_id(StockAnalysisService.reorder(tenant, today=TODAY, show_all=True))[rice.pk]
        assert (row["average"], row["norm"], row["order"], row["state"]) == (D("0.233"), D("2.330"), D("0"), "enough")
        sell(rice, D("11.5"), day(2), total="138000", cost="9000")
        row = by_id(StockAnalysisService.reorder(tenant, today=TODAY))[rice.pk]
        # 18.5 kg in 30 days: 0.617 a day, norm 6.17 kg, 1.5 kg left: 4.67 kg, not rounded to whole kilograms.
        assert (row["average"], row["norm"], row["order"]) == (D("0.617"), D("6.170"), D("4.670"))


# ---------------------------------------------------------------- stock on a date


class TestBalance:
    def test_every_movement_in_its_column(self, tenant):
        variant = goods(tenant, "Choy", created=20)
        move(variant, StockMovement.TYPE_KIRIM, 10, day(10), cost="100", supplier="Alfa")
        sell(variant, 3, day(9))
        move(variant, StockMovement.TYPE_SALE_RESTORE, 1, day(9, time(15, 0)))
        move(variant, StockMovement.TYPE_ISROFGARCHILIK, 1, day(8))
        move(variant, StockMovement.TYPE_TUZATISH, 2, day(7))
        move(variant, StockMovement.TYPE_TENANT_TRANSFER_OUT, 2, day(6))
        move(variant, StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH, 1, day(5))
        move(variant, StockMovement.TYPE_MIJOZ_QAYTARDI, 1, day(4))
        sell(variant, 2, day(2))
        assert Stock.objects.get(product_variant=variant).quantity == D("5")

        report = StockAnalysisService.balance(tenant, start=TODAY - timedelta(days=9), end=TODAY - timedelta(days=4), today=TODAY)
        row = by_id(report)[variant.pk]
        assert row["opening"] == D("10.000")
        assert (row["intake"], row["sold"], row["write_offs"], row["adjustments"]) == (D("0"), D("2.000"), D("1.000"), D("2.000"))
        assert (row["transfers"], row["supplier_returns"], row["customer_returns"]) == (D("-2.000"), D("1.000"), D("1.000"))
        assert row["closing"] == D("7.000")
        assert row["closing_value"] == D("700.00")
        assert row["sale_value"] == D("84000.00")

        first_day = by_id(StockAnalysisService.balance(tenant, start=TODAY - timedelta(days=10), end=TODAY - timedelta(days=10), today=TODAY))
        assert (first_day[variant.pk]["opening"], first_day[variant.pk]["intake"], first_day[variant.pk]["closing"]) == (D("0"), D("10.000"), D("10.000"))

    def test_value_uses_the_price_of_that_date(self, tenant):
        variant = goods(tenant, "Yog‘")
        move(variant, StockMovement.TYPE_KIRIM, 4, day(10), cost="100")
        move(variant, StockMovement.TYPE_KIRIM, 1, day(2), cost="160")
        past = by_id(StockAnalysisService.balance(tenant, start=TODAY - timedelta(days=5), end=TODAY - timedelta(days=5), today=TODAY))
        assert past[variant.pk]["closing_value"] == D("400.00")
        now = by_id(StockAnalysisService.balance(tenant, start=TODAY, end=TODAY, today=TODAY))
        assert now[variant.pk]["closing_value"] == D("800.00")
        assert now[variant.pk]["opening_value"] == D("800.00")

    def test_quiet_products_and_limits(self, tenant):
        sold_out_later = goods(tenant, "Keyin tugagan")
        move(sold_out_later, StockMovement.TYPE_KIRIM, 3, day(20), cost="10")
        sell(sold_out_later, 3, day(1))
        empty = goods(tenant, "Bo‘sh")
        report = StockAnalysisService.balance(tenant, start=TODAY - timedelta(days=5), end=TODAY - timedelta(days=5), today=TODAY)
        # Nothing moved in the period and the stock is 0 today, yet it had 3 on that day.
        assert by_id(report)[sold_out_later.pk]["closing"] == D("3.000")
        assert empty.pk not in by_id(report)
        with_zero = StockAnalysisService.balance(tenant, start=TODAY, end=TODAY, today=TODAY, show_zero=True)
        assert empty.pk in by_id(with_zero)
        assert report["totals"]["by_unit"][0]["closing"] == D("3.000")
        with pytest.raises(StockAnalysisError):
            StockAnalysisService.balance(tenant, start=TODAY, end=TODAY + timedelta(days=1), today=TODAY)


# ---------------------------------------------------------------- ABC


class TestAbc:
    def test_classes_windows_and_stability(self, tenant):
        names = {}
        for name, per_window in (("Birinchi", (10, 10, 10)), ("Ikkinchi", (0, 0, 12)), ("Uchinchi", (3, 3, 3)), ("To‘rtinchi", (1, 0, 0))):
            variant = goods(tenant, name, created=120)
            names[name] = variant
            move(variant, StockMovement.TYPE_KIRIM, 100, day(110), cost="1000")
            for window, quantity in enumerate(per_window):
                if quantity:
                    sell(variant, quantity, day(75 - 30 * window), total=str(quantity * 10000), cost="9000")
        young = goods(tenant, "Yosh", created=20)
        move(young, StockMovement.TYPE_KIRIM, 10, day(19), cost="1000")
        sell(young, 2, day(10), total="20000")
        report = StockAnalysisService.abc(tenant, today=TODAY)
        rows = {row["name"]: row for row in report["rows"]}
        assert [window["date_from"] for window in report["windows"]] == [date(2026, 9, 9), date(2026, 10, 9), date(2026, 11, 8)]
        assert rows["Birinchi"]["quantity"] == D("30.000")
        assert [window["quantity"] for window in rows["Birinchi"]["windows"]] == [D("10.000")] * 3
        # Revenue: 300k, 120k, 90k, 20k, 10k of 540k. Before each: 0%, 56%, 78% (A), 94% (B), 98% (C).
        assert [rows[name]["class_revenue"] for name in ("Birinchi", "Ikkinchi", "Uchinchi", "Yosh", "To‘rtinchi")] == ["A", "A", "A", "B", "C"]
        assert rows["Birinchi"]["stability"]["class"] == "X"
        assert rows["Ikkinchi"]["stability"]["class"] == "Z"
        assert rows["Yosh"]["stability"]["class"] == "new"
        assert rows["Birinchi"]["stock_days"] == D("210.0")  # 70 left, 10 in the last 30 days
        assert report["summary"]["revenue"]["A"] == {"products": 3, "share": D("0.9444")}
        assert report["summary"]["revenue"]["C"] == {"products": 1, "share": D("0.0185")}
        # Profit: 30k, 12k, 9k, 4k (Yosh cost 8000 a piece), 1k: the same classes.
        assert [rows[name]["class_profit"] for name in ("Birinchi", "Ikkinchi", "Uchinchi", "Yosh", "To‘rtinchi")] == ["A", "A", "A", "B", "C"]
        assert rows["To‘rtinchi"]["class_quantity"] == "C"


# ---------------------------------------------------------------- out of stock


class TestOutOfStock:
    def test_lost_days_and_sales(self, tenant):
        variant = goods(tenant, "Qaymoq", created=60)
        move(variant, StockMovement.TYPE_KIRIM, 10, day(15), cost="7000")
        sell(variant, 5, day(12), total="60000", cost="7000")
        sell(variant, 5, day(6), total="60000", cost="7000")
        restocked = goods(tenant, "Kun ichida", created=60)
        move(restocked, StockMovement.TYPE_KIRIM, 1, day(15), cost="1")
        sell(restocked, 1, day(15, time(18, 0)))
        move(restocked, StockMovement.TYPE_KIRIM, 3, day(3, time(9, 0)), cost="1")
        sell(restocked, 3, day(3, time(19, 0)))
        report = StockAnalysisService.out_of_stock(tenant, start=TODAY - timedelta(days=10), end=TODAY - timedelta(days=1), today=TODAY)
        row = by_id(report)[variant.pk]
        # On the shelf from the 10th day back to the 6th: 5 days, 5 sold; out the last 5 days.
        assert (row["in_stock_days"], row["out_days"], row["sold"], row["average"]) == (5, 5, D("5.000"), D("1.000"))
        assert row["lost_quantity"] == D("5.000")
        assert row["price"] == D("12000.00")
        assert row["lost_revenue"] == D("60000.00")
        assert row["lost_profit"] == D("25000.00")
        assert row["out_now"] is True
        # Out for 9 of the 10 days; the day it came in and sold out counts as on the shelf.
        restocked_row = by_id(report)[restocked.pk]
        assert (restocked_row["in_stock_days"], restocked_row["out_days"]) == (1, 9)

    def test_days_before_the_first_intake_are_not_out_of_stock(self, tenant):
        # Made in the catalogue 14 days back, first received 8 days back: not on sale before that.
        fresh = goods(tenant, "Yangi tovar", created=14)
        move(fresh, StockMovement.TYPE_KIRIM, 10, day(8), cost="1000")
        sell(fresh, 2, day(5))
        report = StockAnalysisService.out_of_stock(tenant, start=TODAY - timedelta(days=10), end=TODAY - timedelta(days=1), today=TODAY)
        assert fresh.pk not in by_id(report)

    def test_whole_period_out_uses_the_days_before(self, tenant):
        variant = goods(tenant, "Pishloq", created=100)
        move(variant, StockMovement.TYPE_KIRIM, 20, day(60), cost="5000")
        sell(variant, 20, day(30), total="200000", cost="5000")
        report = StockAnalysisService.out_of_stock(tenant, start=TODAY - timedelta(days=10), end=TODAY - timedelta(days=1), today=TODAY)
        row = by_id(report)[variant.pk]
        assert row["out_days"] == 10
        assert row["average_basis"] == "before"
        # Before the period: on the shelf 31 of the 90 days (it came 60 days back, sold out 30 back).
        assert row["average"] == D("0.645")
        assert row["lost_quantity"] == D("6.452")

    def test_limits(self, tenant):
        with pytest.raises(StockAnalysisError):
            StockAnalysisService.out_of_stock(tenant, start=TODAY - timedelta(days=100), end=TODAY, today=TODAY)


# ---------------------------------------------------------------- frozen money


class TestFrozen:
    def test_excess_over_the_norm_at_batch_cost(self, tenant):
        heavy = goods(tenant, "Un", created=60)
        move(heavy, StockMovement.TYPE_KIRIM, 80, day(40), cost="130")
        sell(heavy, 30, day(15))
        StockBatch.objects.create(tenant=tenant, product_variant=heavy, quantity=D("30"), cost_price=D("100"))
        StockBatch.objects.create(tenant=tenant, product_variant=heavy, quantity=D("20"), cost_price=D("130"))
        idle = goods(tenant, "Turib qolgan")
        move(idle, StockMovement.TYPE_KIRIM, 10, day(50), cost="20")
        StockNormService.set_norm(tenant, idle.pk, actor=tenant.owner, min_quantity=D("4"))
        fine = goods(tenant, "Me’yorida", created=60)
        move(fine, StockMovement.TYPE_KIRIM, 40, day(40), cost="10")
        sell(fine, 30, day(15))
        report = StockAnalysisService.frozen(tenant, today=TODAY)
        rows = by_id(report)
        assert set(rows) == {heavy.pk, idle.pk}
        assert (rows[heavy.pk]["average"], rows[heavy.pk]["norm"], rows[heavy.pk]["excess"]) == (D("1.000"), D("10.000"), D("40.000"))
        assert rows[heavy.pk]["unit_cost"] == D("112.00")
        assert rows[heavy.pk]["frozen"] == D("4480.00")
        assert rows[heavy.pk]["excess_days"] == D("40.0")
        assert (rows[idle.pk]["excess"], rows[idle.pk]["excess_days"], rows[idle.pk]["frozen"]) == (D("6.000"), None, D("120.00"))
        # The whole shelf: 50 × 112 + 10 × 20 + 10 × 10.
        assert report["totals"]["stock_value"] == D("5900.00")
        assert report["totals"]["frozen"] == D("4600.00")
        assert report["totals"]["share"] == D("0.7797")


# ---------------------------------------------------------------- unsold


class TestUnsold:
    def test_days_without_sale_intake_and_count(self, tenant):
        stale = goods(tenant, "Eski", created=90)
        move(stale, StockMovement.TYPE_KIRIM, 10, day(80), cost="50")
        sell(stale, 2, day(40))
        never = goods(tenant, "Hech sotilmagan", created=30)
        move(never, StockMovement.TYPE_KIRIM, 4, day(10), cost="25", supplier="Gamma")
        fresh = goods(tenant, "Yaxshi sotiladi")
        move(fresh, StockMovement.TYPE_KIRIM, 10, day(20), cost="5")
        sell(fresh, 1, day(1))
        counted = WarehouseDocument.objects.create(
            tenant=tenant, kind=WarehouseDocument.KIND_STOCKTAKE, number=1, status=WarehouseDocument.STATUS_COMPLETED,
            created_by=tenant.owner, completed_by=tenant.owner, completed_at=day(12),
        )
        WarehouseDocumentLine.objects.create(document=counted, position=1, product_variant=stale, quantity=D("8"), expected_quantity=D("8"))

        report = StockAnalysisService.unsold(tenant, days=30, today=TODAY)
        rows = by_id(report)
        assert set(rows) == {stale.pk, never.pk}
        assert report["rows"][0]["product_variant_id"] == never.pk
        assert (rows[never.pk]["never_sold"], rows[never.pk]["days_without_sale"]) == (True, 10)
        assert (rows[never.pk]["last_intake"], rows[never.pk]["last_intake_quantity"]) == (date(2026, 11, 27), D("4.000"))
        assert (rows[stale.pk]["last_sale"], rows[stale.pk]["days_without_sale"]) == (date(2026, 10, 28), 40)
        assert (rows[stale.pk]["last_count"], rows[stale.pk]["days_since_count"]) == (date(2026, 11, 25), 12)
        assert rows[stale.pk]["value"] == D("400.00")
        assert report["totals"]["value"] == D("500.00")
        assert set(by_id(StockAnalysisService.unsold(tenant, days=60, today=TODAY))) == {never.pk}
        with pytest.raises(StockAnalysisError):
            StockAnalysisService.unsold(tenant, days=45, today=TODAY)


# ---------------------------------------------------------------- API


REORDER = "/api/v1/analytics/stock/reorder/"


class TestApi:
    def test_needs_stock_permission(self, tenant):
        nobody = staff_with(tenant, "sales.add_sale")
        assert client_for(nobody, tenant).get(REORDER).status_code == 403
        assert client_for(nobody, tenant).get("/api/v1/inventory/stock-norms/settings/").status_code == 403

    def test_money_and_suppliers_need_their_permissions(self, tenant):
        today = timezone.localdate()
        variant = goods(tenant, "Qatiq", created=40, base=today)
        move(variant, StockMovement.TYPE_KIRIM, 20, day(30, base=today), cost="7000", supplier="Alfa")
        sell(variant, 18, day(5, base=today))
        keeper = staff_with(tenant, "inventory.view_stock")
        body = client_for(keeper, tenant).get(REORDER).json()
        row = body["rows"][0]
        assert body["money"] is False and body["suppliers"] is False
        assert "order_sum" not in row and "unit_cost" not in row and "daily_profit" not in row and "supplier" not in row
        assert body["groups"] == [] and "order_sum" not in body["totals"]
        assert row["order"] and body["notes"]

        manager = staff_with(tenant, "inventory.view_stock", "catalog.view_cost_price", "inventory.view_supplier")
        body = client_for(manager, tenant).get(REORDER).json()
        assert body["rows"][0]["supplier"] == "Alfa"
        assert body["rows"][0]["order_sum"]
        assert body["groups"][0]["supplier"] == "Alfa"

        workbook = load_workbook(io.BytesIO(client_for(keeper, tenant).get(REORDER + "export/").content))
        headers, rows = table(workbook["Buyurtma tavsiyasi"])
        assert "Buyurtma summasi" not in headers and "Ta’minotchi" not in headers
        assert rows[0][headers.index("Tovar")] == "Qatiq"
        workbook = load_workbook(io.BytesIO(client_for(manager, tenant).get(REORDER + "export/").content))
        sheet = workbook["Buyurtma tavsiyasi"]
        headers, rows = table(sheet)
        assert headers[0] == "Ta’minotchi" and "Buyurtma summasi" in headers
        assert footer(sheet)["Jami"][headers.index("Buyurtma summasi")] == float(D(body["totals"]["order_sum"]))
        assert "Ro‘yxat: Faqat buyurtma kerak bo‘lgan tovarlar" in sheet["A2"].value

        # One supplier's order, as the page downloads it for that supplier.
        one = client_for(manager, tenant).get(REORDER + "export/", {"supplier": "Alfa", "all": "1"})
        sheet = load_workbook(io.BytesIO(one.content))["Buyurtma tavsiyasi"]
        assert "Ta’minotchi: Alfa · Ro‘yxat: Barcha sotilayotgan tovarlar" in sheet["A2"].value
        assert [row[0] for row in table(sheet)[1]] == ["Alfa"]
        nobody = client_for(manager, tenant).get(REORDER, {"supplier": "-"}).json()
        assert nobody["rows"] == []
        # Without the supplier right the filter is ignored and not named.
        blind = client_for(keeper, tenant).get(REORDER + "export/", {"supplier": "Alfa"})
        assert "Ta’minotchi" not in load_workbook(io.BytesIO(blind.content))["Buyurtma tavsiyasi"]["A2"].value

    def test_without_money_the_order_does_not_follow_money(self, tenant):
        """An order by frozen money (or revenue) would tell the costs: without the right, by quantity."""
        today = timezone.localdate()
        dear = goods(tenant, "Qimmat", created=40, base=today)
        cheap = goods(tenant, "Arzon", created=40, base=today, category=dear.product.category)
        move(dear, StockMovement.TYPE_KIRIM, 5, day(20, base=today), cost="100000")
        move(cheap, StockMovement.TYPE_KIRIM, 50, day(20, base=today), cost="100")
        owner = client_for(tenant.owner, tenant).get("/api/v1/analytics/stock/frozen/").json()
        assert [row["name"] for row in owner["rows"]] == ["Qimmat", "Arzon"]
        keeper = client_for(staff_with(tenant, "inventory.view_stock"), tenant)
        shown = keeper.get("/api/v1/analytics/stock/frozen/").json()
        assert [row["name"] for row in shown["rows"]] == ["Arzon", "Qimmat"]
        assert "frozen" not in shown["rows"][0] and "frozen" not in shown["totals"]
        workbook = load_workbook(io.BytesIO(keeper.get("/api/v1/analytics/stock/frozen/export/").content))
        headers, rows = table(workbook["Muzlagan mablag‘"])
        assert [row[headers.index("Tovar")] for row in rows] == ["Arzon", "Qimmat"]
        assert "Muzlagan mablag‘" not in headers and "Ortiqcha ulushi" in headers

    def test_every_report_answers_and_exports(self, tenant):
        today = timezone.localdate()
        variant = goods(tenant, "Choy", created=100, base=today)
        move(variant, StockMovement.TYPE_KIRIM, 30, day(80, base=today), cost="100")
        sell(variant, 10, day(50, base=today))
        sell(variant, 20, day(20, base=today))
        owner = client_for(tenant.owner, tenant)
        for kind, sheet in (
            ("reorder", "Buyurtma tavsiyasi"), ("balance", "Qoldiq va harakat"), ("abc", "ABC tahlil"),
            ("oos", "Tugab qolgan kunlar (OOS)"), ("frozen", "Muzlagan mablag‘"), ("unsold", "Sotilmayotgan tovarlar"),
        ):
            answer = owner.get(f"/api/v1/analytics/stock/{kind}/")
            assert answer.status_code == 200, (kind, answer.content)
            assert answer.json()["money"] is True
            exported = owner.get(f"/api/v1/analytics/stock/{kind}/export/")
            assert exported.status_code == 200, (kind, exported.content)
            assert sheet in load_workbook(io.BytesIO(exported.content)).sheetnames
        oos = owner.get("/api/v1/analytics/stock/oos/").json()
        assert oos["rows"][0]["out_days"] == 20
        bad = owner.get("/api/v1/analytics/stock/oos/", {"date_from": "2026-01-01", "date_to": "2026-12-01"})
        assert bad.status_code == 400
        assert owner.get("/api/v1/analytics/stock/unsold/", {"days": "x"}).status_code == 400
        assert owner.get("/api/v1/analytics/stock/balance/", {"date_to": "2026-13-01"}).status_code == 400

    def test_norm_endpoints(self, tenant):
        today = timezone.localdate()
        variant = goods(tenant, "Non", created=40, base=today)
        move(variant, StockMovement.TYPE_KIRIM, 40, day(30, base=today), cost="3000")
        sell(variant, 30, day(5, base=today))
        url = f"/api/v1/inventory/stock-norms/{variant.pk}/"
        keeper = client_for(staff_with(tenant, "inventory.view_stock"), tenant)
        shown = keeper.get(url).json()
        assert (shown["min_quantity"], shown["lead_days"], shown["default_lead_days"], shown["can_manage"]) == (None, None, 3, False)
        assert shown["average"] == "1.000" and shown["norm"] == "10.000"
        assert keeper.put(url, {"min_quantity": "5"}, format="json").status_code == 403

        planner = client_for(staff_with(tenant, "inventory.view_stock", "inventory.manage_stock_norms"), tenant)
        changed = planner.put(url, {"min_quantity": "12", "lead_days": 5}, format="json")
        assert changed.status_code == 200
        assert (changed.json()["min_quantity"], changed.json()["lead_days"], changed.json()["norm"]) == ("12.000", 5, "12.000")
        assert planner.put(url, {"min_quantity": "1.5"}, format="json").status_code == 400
        assert planner.put(url, {}, format="json").status_code == 400
        assert planner.put("/api/v1/inventory/stock-norms/999999/", {"lead_days": 1}, format="json").status_code == 404

        other = goods(tenant, "Sut", base=today)
        bulk = planner.post("/api/v1/inventory/stock-norms/bulk/", {"items": [
            {"product_variant_id": variant.pk, "min_quantity": None},
            {"product_variant_id": other.pk, "min_quantity": "3"},
        ]}, format="json")
        assert bulk.status_code == 200 and bulk.json() == {"updated": 2}
        assert StockNorm.objects.get(product_variant=variant).min_quantity is None
        assert StockNorm.objects.get(product_variant=other).min_quantity == D("3")
        twice = planner.post("/api/v1/inventory/stock-norms/bulk/", {"items": [
            {"product_variant_id": other.pk, "min_quantity": "1"}, {"product_variant_id": other.pk, "min_quantity": "2"},
        ]}, format="json")
        assert twice.status_code == 400

        settings_url = "/api/v1/inventory/stock-norms/settings/"
        assert keeper.get(settings_url).json() == {"history_days": 30, "lead_days": 3, "cover_days": 7, "can_manage": False, "norms_count": 1}
        assert keeper.patch(settings_url, {"cover_days": 10}, format="json").status_code == 403
        assert planner.patch(settings_url, {"cover_days": 0}, format="json").status_code == 400
        saved = planner.patch(settings_url, {"cover_days": 10, "history_days": 60}, format="json")
        assert saved.status_code == 200 and saved.json()["cover_days"] == 10
        assert StockPlanningSettings.objects.get(tenant=tenant).history_days == 60

    def test_other_shops_products_are_not_reachable(self, tenant):
        from tests.factories import TenantFactory

        stranger = TenantFactory()
        theirs = ProductVariantFactory(tenant=stranger, product=ProductFactory(tenant=stranger, category=CategoryFactory(tenant=stranger)))
        owner = client_for(tenant.owner, tenant)
        assert owner.get(f"/api/v1/inventory/stock-norms/{theirs.pk}/").status_code == 404
        assert owner.post("/api/v1/inventory/stock-norms/bulk/", {"items": [{"product_variant_id": theirs.pk, "min_quantity": "1"}]}, format="json").status_code == 400
        assert not StockNorm.objects.filter(product_variant=theirs).exists()
