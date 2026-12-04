"""The dashboard is summed by the database in groups; the figures must equal a line-by-line calculation."""
import random
from collections import defaultdict
from datetime import datetime, time, timedelta
from decimal import Decimal as D
from fractions import Fraction

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.analytics.services.analytics_service import AnalyticsService
from apps.sales.models import DebtPayment, Sale, SaleItem
from tests.factories import (
    CategoryFactory, CounterpartyFactory, EmployeeFactory, ProductFactory, ProductVariantFactory, StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

COUNTED = [
    Sale.STATUS_COMPLETED, Sale.STATUS_PARTIALLY_VOIDED, Sale.STATUS_B2B_ACCEPTED,
    Sale.STATUS_B2B_PARTIALLY_ACCEPTED, Sale.STATUS_B2B_PENDING, Sale.STATUS_B2B_RETURN_PENDING,
]


def local(day, clock=time(12, 0)):
    return timezone.make_aware(datetime.combine(day, clock))


def variant_in(tenant, currency="UZS", name="Mahsulot", variant="Standart"):
    category = CategoryFactory(tenant=tenant, currency=currency)
    return ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=category, name=name), name=variant)


_receipt = iter(range(1, 10**6))


def sell(tenant, seller, when, lines, *, payment=Sale.PAYMENT_CASH, currency="UZS", status=Sale.STATUS_COMPLETED,
         b2b_target=None):
    """lines: (variant, quantity, total, cost) plus optional net, voided and accepted quantities."""
    sale = Sale.objects.create(
        tenant=tenant, sold_by=seller, receipt_number=f"AGG-{next(_receipt)}", payment_type=payment, currency=currency,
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


def cents(value):
    """Round an exact amount to cents the way the dashboard formats Decimal values (half to even)."""
    return f"{D(round(Fraction(value) * 100)) / 100:.2f}"


def test_figures_equal_a_line_by_line_calculation_on_random_sales(tenant, owner):
    rng = random.Random(20261204)  # noqa: S311 -- a fixed seed for repeatable test data, not a secret
    today = timezone.localdate()
    sellers = [owner, StaffFactory(first_name="Zuhra", last_name=""), StaffFactory(first_name="", last_name="")]
    for seller in sellers[1:]:
        EmployeeFactory(user=seller, tenant=tenant)
    variants = [variant_in(tenant, "UZS" if index % 2 else "USD", name=f"Tovar {index}") for index in range(8)]
    buyer = TenantFactory()
    customer = CounterpartyFactory(tenant=tenant)
    for _ in range(90):
        status = rng.choice(COUNTED * 3 + ["voided", "b2b_rejected"])
        is_b2b = status.startswith("b2b_")
        picked = rng.sample(variants, rng.randrange(1, 4))
        lines = []
        for variant in picked:
            quantity = rng.choice([D("1"), D("2"), D("3"), D("0.500"), D("1.250"), D("7")])
            total = (quantity * D(rng.choice(["999.99", "1000", "12345.67", "7.01"]))).quantize(D("0.01"))
            net = rng.choice([None, (total * D("0.88")).quantize(D("0.01"))])
            voided = D("0") if is_b2b else rng.choice([D("0"), D("0"), quantity, (quantity / 2).quantize(D("0.001"))])
            accepted = rng.choice([quantity, (quantity / 3).quantize(D("0.001")), D("0")]) if is_b2b else D("0")
            lines.append((variant, quantity, total, rng.choice(["0", "500.25", "777"]), net, voided, accepted))
        sell(
            tenant, rng.choice(sellers), local(today - timedelta(days=rng.randrange(0, 12)), time(rng.randrange(24), rng.randrange(60))),
            lines if rng.random() > 0.05 else [], payment=rng.choice([Sale.PAYMENT_CASH, Sale.PAYMENT_CARD, Sale.PAYMENT_DEBT]),
            currency=picked[0].product.category.currency, status=status, b2b_target=buyer if is_b2b else None,
        )
    for _ in range(12):
        payment = DebtPayment.objects.create(
            tenant=tenant, counterparty=customer, amount=D(rng.randrange(1, 90000)) / 100, recorded_by=owner,
            currency=rng.choice(["UZS", "USD"]), is_correction=rng.random() < 0.2,
        )
        DebtPayment.objects.filter(pk=payment.pk).update(paid_at=local(today - timedelta(days=rng.randrange(0, 12)), time(rng.randrange(24), 30)))

    summary = AnalyticsService.get_dashboard_summary(tenant=tenant, period="this_week")
    start, end = AnalyticsService.resolve_date_range("this_week")

    # The same rules, one line at a time, in exact fractions.
    totals, days, methods, per_seller, per_product = defaultdict(Fraction), defaultdict(lambda: defaultdict(Fraction)), \
        defaultdict(lambda: defaultdict(Fraction)), defaultdict(lambda: defaultdict(Fraction)), defaultdict(lambda: defaultdict(Fraction))
    sales = Sale.objects.filter(tenant=tenant, status__in=COUNTED, created_at__range=(start, end)).select_related("sold_by")
    for sale in sales:
        code, debt = sale.currency.lower(), sale.payment_type == Sale.PAYMENT_DEBT
        day = days[timezone.localtime(sale.created_at).strftime("%Y-%m-%d")]
        seller = per_seller[sale.sold_by_id]
        totals["sales"] += 1
        totals[f"sales_{code}"] += 1
        day["sales_count"] += 1
        seller["sales_count"] += 1
        methods[sale.payment_type]["count"] += 1
        if debt:
            totals["debt_count"] += 1
            day["debt_count"] += 1
        for item in sale.items.all():
            b2b = sale.b2b_target_tenant_id or sale.status.startswith("b2b_")
            active = item.b2b_accepted_quantity if b2b else item.quantity - item.voided_quantity
            if active <= 0:
                continue
            share = Fraction(active) / Fraction(item.quantity)
            revenue = share * Fraction(item.total_price)
            net = item.net_amount if item.net_amount is not None else item.total_price
            profit = share * Fraction(net) - Fraction(active) * Fraction(item.cost_price)
            totals[f"profit_{code}"] += profit
            totals[f"{'debt' if debt else sale.payment_type}_{code}"] += revenue
            day[f"total_sales_{code}"] += revenue
            day[f"profit_{code}"] += profit
            day[f"{'debt_sales' if debt else 'revenue'}_{code}"] += revenue
            methods[sale.payment_type][f"amount_{code}"] += revenue
            seller[f"total_amount_{code}"] += revenue
            seller[f"{'debt_amount' if debt else 'revenue'}_{code}"] += revenue
            product = per_product[item.product_variant_id]
            product["quantity"] += Fraction(active)
            product["revenue"] += revenue
            product["profit"] += profit
            product["debt_revenue" if debt else "cash_revenue"] += revenue
    collected = defaultdict(Fraction)
    for payment in DebtPayment.objects.filter(tenant=tenant, is_correction=False, paid_at__range=(start, end)):
        code = payment.currency.lower()
        collected[code] += Fraction(payment.amount)
        collected["count"] += 1
        days[timezone.localtime(payment.paid_at).strftime("%Y-%m-%d")][f"revenue_{code}"] += Fraction(payment.amount)

    assert totals["sales"] > 40, "the random shop must have enough counted sales to mean something"
    kpi = summary["kpi"]
    assert kpi["sales_count"] == totals["sales"]
    assert kpi["debt_sales_count"] == totals["debt_count"]
    assert kpi["collected_debt_count"] == collected["count"]
    for code in ("uzs", "usd"):
        gross = totals[f"cash_{code}"] + totals[f"card_{code}"] + totals[f"debt_{code}"]
        assert kpi[f"cash_revenue_{code}"] == cents(totals[f"cash_{code}"])
        assert kpi[f"card_revenue_{code}"] == cents(totals[f"card_{code}"])
        assert kpi[f"debt_sales_{code}"] == cents(totals[f"debt_{code}"])
        assert kpi[f"total_sales_{code}"] == cents(gross)
        assert kpi[f"net_profit_{code}"] == cents(totals[f"profit_{code}"])
        assert kpi[f"total_cost_{code}"] == cents(max(Fraction(0), gross - totals[f"profit_{code}"]))
        assert kpi[f"collected_debt_{code}"] == cents(collected[code])
        assert kpi[f"total_revenue_{code}"] == cents(totals[f"cash_{code}"] + totals[f"card_{code}"] + collected[code])
        assert kpi[f"average_check_{code}"] == cents(gross / totals[f"sales_{code}"])
        assert summary[f"net_profit_{code}"] == kpi[f"net_profit_{code}"]

    assert [row["date"] for row in summary["sales_chart"]] == [str(today - timedelta(days=back)) for back in range(6, -1, -1)]
    for row in summary["sales_chart"]:
        expected = days[row["date"]]
        assert (row["sales_count"], row["debt_count"]) == (expected["sales_count"], expected["debt_count"])
        for key in ("revenue", "debt_sales", "total_sales", "profit"):
            for code in ("uzs", "usd"):
                assert row[f"{key}_{code}"] == cents(expected[f"{key}_{code}"]), (row["date"], key, code)

    for method in ("cash", "card", "debt"):
        assert summary["payment_methods"][method] == {
            "count": methods[method]["count"],
            "amount_uzs": cents(methods[method]["amount_uzs"]), "amount_usd": cents(methods[method]["amount_usd"]),
        }
    assert summary["payment_methods"]["debt_collection"] == {
        "count": collected["count"], "amount_uzs": cents(collected["uzs"]), "amount_usd": cents(collected["usd"]),
    }

    names = {owner.pk: " ".join(filter(None, [owner.first_name, owner.last_name])) or owner.username,
             sellers[1].pk: "Zuhra", sellers[2].pk: sellers[2].username}
    board = {row["name"]: row for row in summary["cashiers_leaderboard"]}
    assert set(board) == {names[seller_id] for seller_id in per_seller}
    assert [row["sales_count"] for row in summary["cashiers_leaderboard"]] == sorted(
        (int(row["sales_count"]) for row in per_seller.values()), reverse=True)
    for seller_id, expected in per_seller.items():
        row = board[names[seller_id]]
        assert row["sales_count"] == expected["sales_count"]
        for key in ("total_amount", "revenue", "debt_amount"):
            for code in ("uzs", "usd"):
                assert row[f"{key}_{code}"] == cents(expected[f"{key}_{code}"]), (names[seller_id], key, code)

    top = summary["top_products"]
    assert len(top) == len(per_product) == 8
    assert [D(row["revenue"]) for row in top] == sorted((D(row["revenue"]) for row in top), reverse=True)
    by_name = {f"{variant.product.name} ({variant.name})": per_product[variant.pk] for variant in variants}
    for row in top:
        expected = by_name[row["name"]]
        assert row["quantity_sold"] == f"{D(expected['quantity'].numerator) / D(expected['quantity'].denominator):.3f}"
        assert row["revenue"] == cents(expected["revenue"])
        assert row["profit"] == cents(expected["profit"])
        assert row["cash_revenue"] == cents(expected["cash_revenue"])
        assert row["debt_revenue"] == cents(expected["debt_revenue"])


def test_the_dashboard_reads_grouped_totals_and_never_one_row_per_sale(tenant, owner):
    today = timezone.localdate()
    variants = [variant_in(tenant, name=f"Tovar {index}") for index in range(12)]

    def add_sales(count):
        for index in range(count):
            sell(tenant, owner, local(today - timedelta(days=index % 3), time(9, index % 60)),
                 [(variants[index % 12], "2", "2000", "500"), (variants[(index + 5) % 12], "1", "900", "400")])

    add_sales(3)
    with CaptureQueriesContext(connection) as few:
        AnalyticsService.get_dashboard_summary(tenant=tenant, period="this_year")
    add_sales(60)
    with CaptureQueriesContext(connection) as many:
        summary = AnalyticsService.get_dashboard_summary(tenant=tenant, period="this_year")

    assert summary["sales_count"] == 63
    assert len(many) == len(few), "more sales must not mean more queries"
    for query in many:
        # A column of one sale or one line in the SELECT list would mean rows are loaded to be summed in Python.
        selected = query["sql"].split(" FROM ")[0]
        assert '"sales_sale"."receipt_number"' not in selected
        assert '"sales_saleitem"."unit_price"' not in selected
    sales_reads = [query["sql"] for query in many if ' FROM "sales_sale"' in query["sql"] or ' FROM "sales_saleitem"' in query["sql"]]
    assert sales_reads and all("GROUP BY" in sql or "SUM(" in sql or "COUNT(" in sql for sql in sales_reads)


def test_a_sale_belongs_to_its_tashkent_day_and_the_day_before_feeds_the_comparison(tenant, owner):
    today = timezone.localdate()
    variant = variant_in(tenant)
    sell(tenant, owner, local(today, time(0, 0, 1)), [(variant, "1", "1000", "400")])
    sell(tenant, owner, local(today - timedelta(days=1), time(23, 59, 59)), [(variant, "1", "5000", "1000")])

    day = AnalyticsService.get_dashboard_summary(tenant=tenant, period="today")
    assert day["sales_count"] == 1
    assert day["net_profit_uzs"] == "600.00"
    assert day["prev_net_profit_uzs"] == "4000.00"
    assert [(row["date"], row["profit_uzs"], row["prev_date"], row["prev_profit_uzs"]) for row in day["sales_chart"]] == [
        (str(today), "600.00", str(today - timedelta(days=1)), "4000.00"),
    ]

    week = {row["date"]: row for row in AnalyticsService.get_dashboard_summary(tenant=tenant, period="this_week")["sales_chart"]}
    assert week[str(today)]["sales_count"] == 1 and week[str(today - timedelta(days=1))]["sales_count"] == 1
    assert week[str(today - timedelta(days=1))]["total_sales_uzs"] == "5000.00"


def test_a_part_of_a_line_is_an_exact_amount_in_this_period_and_the_previous_one(tenant, owner):
    today = timezone.localdate()
    variant = variant_in(tenant)
    # Half of 3 units is kept: 1.5 x 100.01 / 3 = 50.005 and 1.5 x 100.03 / 3 = 50.015, exactly.
    for day in (today, today - timedelta(days=1)):
        sell(tenant, owner, local(day), [(variant, "3", "100.01", "0", None, "1.5")], status=Sale.STATUS_PARTIALLY_VOIDED)
    first = AnalyticsService.get_dashboard_summary(tenant=tenant, period="today")
    assert (first["total_sales_uzs"], first["net_profit_uzs"], first["prev_net_profit_uzs"]) == ("50.00", "50.00", "50.00")

    SaleItem.objects.filter(sale__tenant=tenant).update(total_price=D("100.03"))
    second = AnalyticsService.get_dashboard_summary(tenant=tenant, period="today")
    assert (second["total_sales_uzs"], second["net_profit_uzs"], second["prev_net_profit_uzs"]) == ("50.02", "50.02", "50.02")
    assert second["store_overview"]["all_time_sales_uzs"] == "100.03"  # two exact halves of a cent add up


def test_equal_rows_list_the_most_recent_first_and_a_two_currency_product_keeps_its_oldest_currency(tenant, owner):
    today = timezone.localdate()
    named = StaffFactory(first_name="Ali", last_name="Valiyev")
    plain = StaffFactory(first_name="", last_name="")
    for seller in (named, plain):
        EmployeeFactory(user=seller, tenant=tenant)
    older, newer, mixed = variant_in(tenant, name="Eski"), variant_in(tenant, name="Yangi"), variant_in(tenant, name="Aralash")
    sell(tenant, named, local(today, time(9)), [(older, "1", "1000", "0")])
    sell(tenant, plain, local(today, time(10)), [(newer, "1", "1000", "0")])
    sell(tenant, named, local(today, time(8)), [(mixed, "1", "300", "0")], currency="USD")
    sell(tenant, plain, local(today, time(11)), [(mixed, "1", "400", "0")])

    summary = AnalyticsService.get_dashboard_summary(tenant=tenant, period="today")

    assert [(row["name"], row["revenue"], row["currency"]) for row in summary["top_products"]] == [
        ("Yangi (Standart)", "1000.00", "UZS"), ("Eski (Standart)", "1000.00", "UZS"), ("Aralash (Standart)", "700.00", "USD"),
    ]
    assert [(row["name"], row["sales_count"]) for row in summary["cashiers_leaderboard"]] == [
        (plain.username, 2), ("Ali Valiyev", 2),
    ]
