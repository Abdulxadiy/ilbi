"""F-11: till promotions ("buy N, get M free" and percent off for a period)."""

from datetime import date, timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from django.core import signing
from django.test import override_settings
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.analytics.services.daily_summary_service import DailySummaryService
from apps.analytics.services.period_report_service import PeriodReportService
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core import event_clock
from apps.core.formatting import format_money
from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.local import set_state
from apps.desktop_sync.models import SyncDevice
from apps.desktop_sync.protocol import LOCAL_ID_START, replaying
from apps.desktop_sync.snapshots import LABELS, export_snapshot
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from apps.sales import promotions as promos
from apps.sales.models import Promotion, Sale
from apps.sales.services import SaleService
from apps.sales.services.promotion_service import PromotionService, PromotionServiceError
from apps.sales.services.sale_service import SaleServiceError
from apps.sales.tasks import notify_sale_task
from tests.factories import CategoryFactory, CounterpartyFactory, EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"
PROMOTIONS = "/api/v1/sales/promotions/"
TILL = "/api/v1/sales/pos-promotions/"
QUOTE = "/api/v1/sales/pos-promotions/quote/"


def staff_with(tenant, *codes):
    user = StaffFactory()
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


def goods(tenant, owner, name, price, category=None):
    extra = {"product__category": category} if category is not None else {"product__category__tenant": tenant}
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__name=name,
        price_recommended=Decimal(price), price_min=Decimal(price), **extra,
    )
    StockService.intake(
        tenant=tenant, product_variant=variant, quantity=Decimal("100"), cost_price=Decimal("5000"), created_by=owner
    )
    return variant


@pytest.fixture
def apples(tenant, owner):
    return goods(tenant, owner, "Olma", "10000.00")


@pytest.fixture
def honey(tenant, owner):
    return goods(tenant, owner, "Asal", "25000.00")


def gift(tenant, owner, buy, n, get, m, **extra):
    return PromotionService.create(tenant, actor=owner, data={
        "name": extra.pop("name", f"{n} + {m}"), "kind": "gift", "buy_variant": buy.pk, "buy_quantity": n,
        "gift_variant": get.pk, "gift_quantity": m, **extra,
    })


def percent(tenant, owner, value, *, variants=None, **extra):
    data = {"name": extra.pop("name", f"{value}%"), "kind": "percent", "percent": Decimal(str(value)), **extra}
    if variants is not None:
        data["scope"] = "products"
    return PromotionService.create(tenant, actor=owner, data=data, variants=[v.pk for v in variants or []])


def line(variant, quantity, price, discount=None):
    item = {"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": str(price)}
    if discount:
        item["discount"] = {"kind": discount[0], "value": str(discount[1])}
    return item


def cart(*rows):
    return ",".join(f"{variant.pk}:{quantity}:{price}" for variant, quantity, price in rows)


def quote(client, *rows, **params):
    response = client.get(QUOTE, {"items": cart(*rows), **params})
    assert response.status_code == 200, response.data
    return response.data


def sell(client, *items, claim, discount=None, **extra):
    body = {"items": list(items), "payment_type": "cash", **extra}
    if claim is not None:
        body["promotions"] = claim
    if discount:
        body["discount"] = {"kind": discount[0], "value": str(discount[1])}
    return client.post(SALES, body, format="json")


def rule(id, kind, **fields):
    return promos.Rule(id=id, name=f"A{id}", kind=kind, **fields)


def L(key, quantity, price, category=None):  # noqa: N802 - reads like the planner's own Line
    return promos.Line(key, f"T{key}", Decimal(str(quantity)), Decimal(str(price)), category)


def effects(result):
    return [
        (e.promotion, e.variant, e.kind, e.off, e.free_quantity, e.percent) for e in result.effects
    ]


# --- How a promotion is counted ---------------------------------------------------------


def test_same_product_gift_frees_every_n_plus_m_th_unit():
    two_plus_one = rule(1, "gift", buy_variant=7, buy_quantity=2, gift_variant=7, gift_quantity=1)
    result = promos.plan([two_plus_one], [L(7, 7, "1000")])
    assert effects(result) == [(1, 7, "gift", Decimal("2000.00"), Decimal("2"), None)]
    assert result.hints == []  # one unit left: not enough to start another group

    short = promos.plan([two_plus_one], [L(7, 5, "1000")])
    assert effects(short) == [(1, 7, "gift", Decimal("1000.00"), Decimal("1"), None)]
    assert [(h["variant"], h["quantity"], h["add"]) for h in short.hints] == [(7, "1", True)]
    assert "yana 1 dona qo‘shilsa, 1 donasi sovg‘a" in short.hints[0]["text"]


def test_gift_of_another_product_comes_off_its_line_and_the_till_suggests_the_rest():
    three_get_one = rule(1, "gift", buy_variant=1, buy_quantity=3, gift_variant=2, gift_quantity=1)
    result = promos.plan([three_get_one], [L(1, 6, "1000"), L(2, 1, "4000.50")])
    assert effects(result) == [(1, 2, "gift", Decimal("4000.50"), Decimal("1"), None)]
    # Two gifts earned, one taken: the till offers the other.
    assert [(h["variant"], h["quantity"], h["add"]) for h in result.hints] == [(2, "1", True)]

    missing = promos.plan([three_get_one], [L(1, 2, "1000"), L(2, 1, "4000")])
    assert missing.effects == []
    assert [(h["variant"], h["quantity"], h["add"]) for h in missing.hints] == [(1, "1", False)]


def test_times_per_receipt_caps_the_gifts():
    capped = rule(1, "gift", buy_variant=1, buy_quantity=1, gift_variant=1, gift_quantity=1, times=2)
    result = promos.plan([capped], [L(1, 9, "100")])
    assert effects(result) == [(1, 1, "gift", Decimal("200.00"), Decimal("2"), None)]
    assert result.hints == []  # capped: no "add one more" hint


def test_gift_promotions_share_the_units_oldest_first():
    first = rule(1, "gift", buy_variant=1, buy_quantity=2, gift_variant=1, gift_quantity=1)
    second = rule(2, "gift", buy_variant=1, buy_quantity=2, gift_variant=2, gift_quantity=1)
    result = promos.plan([first, second], [L(1, 3, "1000"), L(2, 1, "500")])
    # The first promotion used all three units, so the second has nothing to count.
    assert effects(result) == [(1, 1, "gift", Decimal("1000.00"), Decimal("1"), None)]
    assert [(h["promotion"], h["add"]) for h in result.hints] == [(2, False)]


def test_a_line_takes_its_best_percent_on_what_the_gifts_left():
    gift_rule = rule(1, "gift", buy_variant=1, buy_quantity=2, gift_variant=1, gift_quantity=1)
    everything = rule(2, "percent", percent=Decimal("10"))
    category = rule(3, "percent", percent=Decimal("15"), scope="category", categories=frozenset({9}))
    older_tie = rule(4, "percent", percent=Decimal("15"), scope="products", variants=frozenset({3}))
    newer_tie = rule(5, "percent", percent=Decimal("15"), scope="products", variants=frozenset({3}))
    result = promos.plan(
        [gift_rule, everything, category, older_tie, newer_tie],
        [L(1, 3, "1000", category=9), L(2, 1, "333.33"), L(3, 2, "100")],
    )
    assert effects(result) == [
        (1, 1, "gift", Decimal("1000.00"), Decimal("1"), None),
        # 15% of the two units still paid for, not of all three.
        (3, 1, "percent", Decimal("300.00"), None, Decimal("15")),
        (2, 2, "percent", Decimal("33.33"), None, Decimal("10")),
        (4, 3, "percent", Decimal("30.00"), None, Decimal("15")),
    ]


def test_a_minimum_counts_the_cart_before_promotions_and_says_what_is_missing():
    big_cart = rule(1, "percent", percent=Decimal("5"), min_total=Decimal("100000"))
    assert promos.plan([big_cart], [L(1, 9, "10000")]).effects == []
    hint = promos.plan([big_cart], [L(1, 9, "10000")]).hints[0]
    assert hint["amount"] == "10000.00" and "yana 10 000 so‘m" in hint["text"]
    assert effects(promos.plan([big_cart], [L(1, 10, "10000")])) == [(1, 1, "percent", Decimal("5000.00"), None, Decimal("5"))]


def test_a_line_never_drops_to_nothing():
    almost_all = rule(1, "percent", percent=Decimal("99.99"))
    result = promos.plan([almost_all], [L(1, 1, "0.02")])
    assert effects(result) == [(1, 1, "percent", Decimal("0.01"), None, Decimal("99.99"))]
    assert promos.plan([almost_all], [L(1, 1, "0.01")]).effects == []


def test_rules_from_the_cloud_are_checked_and_dated():
    good = promos.rule_dict(rule(1, "gift", buy_variant=1, buy_quantity=2, gift_variant=1, gift_quantity=1,
                                 starts_on=date(2026, 12, 1), ends_on=date(2026, 12, 31)))
    assert promos.rule_from_dict(good).runs_on(date(2026, 12, 31))
    assert not promos.rule_from_dict(good).runs_on(date(2027, 1, 1))
    for broken in ({**good, "kind": "lottery"}, {**good, "buy_quantity": 0}, {**good, "starts_on": "kecha"},
                   {"id": 2, "kind": "percent", "percent": "100"}, {"id": 3, "kind": "percent", "percent": "NaN"}, {}):
        assert promos.rule_from_dict(broken) is None


# --- At the till -------------------------------------------------------------------------


def test_quote_then_sale_with_a_gift(tenant, owner, apples):
    promotion = gift(tenant, owner, apples, 2, apples, 1, name="2 + 1 Olma")
    client = client_for(owner, tenant)
    listed = client.get(TILL)
    assert listed.status_code == 200
    assert [row["text"] for row in listed.data["promotions"]] == ["2 + 1: «Olma» — har 3 donadan 1 donasi sovg‘a"]
    # The till settings say a promotion runs, so the till starts asking about its cart.
    assert client.get("/api/v1/sales/pos-settings/").data["promotions_running"] == 1

    shown = quote(client, (apples, 3, "10000"))
    assert shown["off"] == "10000.00" and shown["amount"] == "10000.00" and shown["hints"] == []
    assert shown["lines"] == [{
        "variant": apples.pk, "off": "10000.00", "amount": "10000.00", "free_quantity": "1",
        "items": [{"id": promotion.pk, "name": "2 + 1 Olma", "kind": "gift", "off": "10000.00",
                   "free_quantity": "1", "percent": None}],
    }]
    response = sell(client, line(apples, 3, "10000"), claim=shown["claim"])
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    item = sale.items.get()
    assert sale.total_amount == Decimal("20000.00")
    assert (item.unit_price, item.quantity, item.total_price) == (Decimal("10000.00"), Decimal("3.000"), Decimal("20000.00"))
    assert item.product_snapshot["promotion"] == {
        "version": 1, "off": "10000.00", "amount": "10000.00",
        "items": [{"id": promotion.pk, "name": "2 + 1 Olma", "kind": "gift", "off": "10000.00",
                   "free_quantity": "1", "percent": None}],
    }
    assert sale.receipt_snapshot["promotion"] == {
        "version": 1, "amount": "10000.00",
        "items": [{"id": promotion.pk, "name": "2 + 1 Olma", "kind": "gift", "off": "10000.00",
                   "free_quantity": "1", "percent": None}],
    }
    assert "discount" not in sale.receipt_snapshot
    data = response.data[0]
    assert data["promotion"]["amount"] == "10000.00"
    assert data["items"][0]["promotion"]["items"][0]["free_quantity"] == "1.000"
    public = APIClient().get(f"/api/v1/sales/public/receipt/{sale.public_token}/")
    assert public.status_code == 200
    assert public.data["promotion"]["items"][0]["name"] == "2 + 1 Olma"
    assert public.data["items"][0]["promotion"]["amount"] == "10000.00"


def test_a_sale_is_refused_when_its_promotions_changed(tenant, owner, apples, honey):
    client = client_for(owner, tenant)
    before = quote(client, (honey, 2, "25000"))
    assert before["claim"] == []
    percent(tenant, owner, 20, variants=[honey], name="Asal haftaligi")
    refused = sell(client, line(honey, 2, "25000"), claim=before["claim"])
    assert refused.status_code == 409
    assert refused.data["code"] == "promotions_changed"
    assert refused.data["promotions"]["off"] == "10000.00"
    assert not Sale.objects.exists()
    # The till shows the new total and sends the new claim.
    accepted = sell(client, line(honey, 2, "25000"), claim=refused.data["promotions"]["claim"])
    assert accepted.status_code == 201, accepted.data
    assert Sale.objects.get().total_amount == Decimal("40000.00")


def test_a_forged_claim_is_refused(tenant, owner, apples):
    promotion = percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    claim = quote(client, (apples, 1, "10000"))["claim"]
    forged = [{**claim[0], "off": "9000.00", "percent": "90"}]
    assert sell(client, line(apples, 1, "10000"), claim=forged).status_code == 409
    other = [{**claim[0], "promotion": promotion.pk + 50}]
    assert sell(client, line(apples, 1, "10000"), claim=other).status_code == 409
    assert sell(client, line(apples, 1, "10000"), claim=[{"promotion": 1}]).status_code == 400
    assert not Sale.objects.exists()


def test_an_app_that_sends_no_claim_gets_no_promotion(tenant, owner, apples):
    percent(tenant, owner, 10)
    response = sell(client_for(owner, tenant), line(apples, 1, "10000"), claim=None)
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    assert sale.total_amount == Decimal("10000.00") and "promotion" not in sale.receipt_snapshot


def test_partner_and_transfer_sales_get_no_promotion(tenant, owner, apples):
    percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    assert quote(client, (apples, 1, "8000"), partner="1")["claim"] == []
    partner = CounterpartyFactory(tenant=tenant)
    claim = quote(client, (apples, 1, "10000"))["claim"]
    refused = sell(client, line(apples, 1, "8000"), claim=claim, is_partner_sale=True, counterparty_id=partner.pk)
    assert refused.status_code == 400
    assert "Ulgurji va B2B savdoda aksiya qo‘llanmaydi" in refused.data["detail"]
    plain = sell(client, line(apples, 1, "8000"), claim=[], is_partner_sale=True, counterparty_id=partner.pk)
    assert plain.status_code == 201, plain.data


def test_discounts_count_from_the_promotion_price(tenant, owner, apples, honey):
    percent(tenant, owner, 20, variants=[honey])
    cashier = staff_with(tenant, "sales.add_sale", "sales.give_discount")
    client = client_for(cashier, tenant)
    claim = quote(client, (honey, 2, "25000"))["claim"]
    # 10% is within the default staff limit, counted from the promotion price (40 000).
    response = sell(client, line(honey, 2, "25000", ("percent", 10)), claim=claim)
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    item = sale.items.get()
    assert sale.total_amount == Decimal("36000.00")
    assert item.product_snapshot["promotion"]["amount"] == "10000.00"
    assert item.product_snapshot["discount"]["amount"] == "4000.00"
    assert sale.receipt_snapshot["discount"]["total_before"] == "40000.00"


def test_a_free_line_takes_no_share_of_a_receipt_discount(tenant, owner, apples, honey):
    gift(tenant, owner, apples, 2, honey, 1, name="Olma olsangiz, asal sovg‘a")
    client = client_for(owner, tenant)
    claim = quote(client, (apples, 2, "10000"), (honey, 1, "25000"))["claim"]
    response = sell(client, line(apples, 2, "10000"), line(honey, 1, "25000"), claim=claim, discount=("amount", "1000"))
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    assert sale.total_amount == Decimal("19000.00")
    honey_line = sale.items.get(product_variant=honey)
    assert honey_line.total_price == Decimal("0.00")
    assert honey_line.product_snapshot["promotion"]["amount"] == "25000.00"
    assert "discount" not in honey_line.product_snapshot
    # A free line cannot take a discount of its own.
    refused = sell(client, line(apples, 2, "10000"), line(honey, 1, "25000", ("amount", "100")), claim=claim)
    assert refused.status_code == 400 and "«Asal» uchun chegirma summadan kam" in refused.data["detail"]


def test_vat_on_top_counts_what_the_customer_did_not_pay(tenant, owner, apples):
    tenant.is_vat_payer, tenant.vat_rate, tenant.price_includes_vat = True, Decimal("12.00"), False
    tenant.save(update_fields=["is_vat_payer", "vat_rate", "price_includes_vat"])
    percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    shown = quote(client, (apples, 1, "10000"))
    # 1 000 off the price before VAT, so 1 120 less to pay.
    assert (shown["off"], shown["amount"]) == ("1000.00", "1120.00")
    response = sell(
        client, line(apples, 1, "10000"), claim=shown["claim"],
        expected_tax_settings={"is_vat_payer": True, "vat_rate": "12.00", "price_includes_vat": False},
    )
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    assert sale.total_amount == Decimal("10080.00")
    assert sale.receipt_snapshot["promotion"]["amount"] == "1120.00"


def test_the_claim_is_part_of_the_idempotent_cart(tenant, owner, apples):
    percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    claim = quote(client, (apples, 1, "10000"))["claim"]
    first = sell(client, line(apples, 1, "10000"), claim=claim, idempotency_key="promo-1")
    again = sell(client, line(apples, 1, "10000"), claim=claim, idempotency_key="promo-1")
    assert first.status_code == again.status_code == 201
    assert again.data == first.data
    without = sell(client, line(apples, 1, "10000"), claim=None, idempotency_key="promo-1")
    assert without.status_code == 400 and "Idempotency" in without.data["detail"]
    assert Sale.objects.count() == 1


def test_scheduled_stopped_and_ended_promotions_do_not_run(tenant, owner, apples):
    today = event_clock.localdate()
    percent(tenant, owner, 10, starts_on=today + timedelta(days=1), name="Ertaga")
    percent(tenant, owner, 20, ends_on=today - timedelta(days=1), starts_on=today - timedelta(days=9), name="Kecha")
    percent(tenant, owner, 30, is_active=False, name="To‘xtatilgan")
    assert quote(client_for(owner, tenant), (apples, 1, "10000"))["claim"] == []


def test_category_promotion_takes_subcategories(tenant, owner):
    drinks = CategoryFactory(tenant=tenant, name="Ichimliklar")
    juices = CategoryFactory(tenant=tenant, name="Sharbatlar", parent=drinks)
    juice = goods(tenant, owner, "Sharbat", "12000.00", category=juices)
    bread = goods(tenant, owner, "Non", "4000.00")
    PromotionService.create(tenant, actor=owner, data={
        "name": "Ichimliklar 25%", "kind": "percent", "percent": Decimal("25"), "scope": "category", "category": drinks.pk,
    })
    shown = quote(client_for(owner, tenant), (juice, 1, "12000"), (bread, 1, "4000"))
    assert [(row["variant"], row["off"]) for row in shown["lines"]] == [(juice.pk, "3000.00")]


def test_quote_reads_the_catalog_price_and_refuses_a_broken_cart(tenant, owner, apples):
    percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    assert client.get(QUOTE, {"items": f"{apples.pk}:2"}).data["off"] == "2000.00"
    for broken in ("x:1", f"{apples.pk}:0", f"{apples.pk}:1:-5", f"{apples.pk}:1,{apples.pk}:2", f"{apples.pk}:1.0001"):
        assert client.get(QUOTE, {"items": broken}).status_code == 400, broken
    cashier_without_till = staff_with(tenant, "catalog.view_product")
    assert client_for(cashier_without_till, tenant).get(QUOTE, {"items": f"{apples.pk}:1"}).status_code == 403


def test_returning_a_line_gives_back_what_was_paid_for_it(tenant, owner, apples):
    gift(tenant, owner, apples, 2, apples, 1)
    client = client_for(owner, tenant)
    claim = quote(client, (apples, 3, "10000"))["claim"]
    assert sell(client, line(apples, 3, "10000"), claim=claim).status_code == 201
    item = Sale.objects.get().items.get()
    one = client.post(f"/api/v1/sales/items/{item.pk}/void/", {"quantity": "1", "reason": "Qaytardi"}, format="json")
    assert one.status_code == 200, one.data
    # What the line cost is shared over its units, free ones included.
    assert Sale.objects.get().refunded_amount == Decimal("6666.67")
    today = event_clock.localdate()
    row = DailySummaryService.build(tenant=tenant, start=today, end=today)["days"][0]
    assert (row["sales"], row["promotion"]) == (Decimal("13333.33"), Decimal("6666.67"))
    rest = client.post(f"/api/v1/sales/items/{item.pk}/void/", {"quantity": "2", "reason": "Qaytardi"}, format="json")
    assert rest.status_code == 200, rest.data
    sale = Sale.objects.get()
    assert sale.refunded_amount == Decimal("20000.00")
    # A fully voided receipt no longer counts for the promotion.
    assert PromotionService.stats(tenant, [Promotion.objects.get().pk]) == {}


# --- Reports -----------------------------------------------------------------------------


def test_z_report_summaries_and_exports_show_the_promotions(tenant, owner, apples, honey, django_capture_on_commit_callbacks):
    gift(tenant, owner, apples, 2, apples, 1, name="2 + 1 Olma")
    percent(tenant, owner, 20, variants=[honey], name="Asal 20%")
    client = client_for(owner, tenant)
    claim = quote(client, (apples, 3, "10000"), (honey, 2, "25000"))["claim"]
    assert sell(client, line(apples, 3, "10000"), line(honey, 2, "25000"), claim=claim).status_code == 201
    status = client.get("/api/v1/cashbox/shift/current/")
    assert status.data["promotion_uzs"] == "20000.00" and status.data["discount_uzs"] == "0.00"
    assert status.data["total_sale_cash_uzs"] == "60000.00"
    closed = client.post("/api/v1/cashbox/shift/close/", {"actual_cash_uzs": "60000", "actual_cash_usd": "0"}, format="json")
    assert closed.status_code in (200, 201), closed.data
    report = client.get("/api/v1/cashbox/reports/").data[0]
    assert (report["promotion_uzs"], report["promotion_usd"]) == ("20000.00", "0.00")
    assert client.get(f"/api/v1/cashbox/reports/{report['id']}/").data["promotion_uzs"] == "20000.00"
    from apps.cashbox.models import DailyCashReport

    saved = DailyCashReport.objects.get()
    assert "Aksiyalar (savdodan ayrilgan): <code>20,000.00 UZS</code>" in CashboxService.format_daily_telegram_report(saved)
    assert "Chegirma (savdodan ayrilgan)" not in CashboxService.format_daily_telegram_report(saved)
    assert "Aksiyalar (savdodan ayrilgan): `20,000.00 UZS`" in CashboxService.format_daily_report_message(saved)

    today = event_clock.localdate()
    daily = DailySummaryService.build(tenant=tenant, start=today, end=today)
    assert daily["totals"]["promotion"] == Decimal("20000.00")
    assert daily["totals"]["sales"] == Decimal("60000.00")
    period = PeriodReportService.build(tenant=tenant, start=today, end=today)
    assert {row["product"]: row["promotion"] for row in period["products"]} == {
        "Olma": Decimal("10000.00"), "Asal": Decimal("10000.00"),
    }
    assert period["sellers"][0]["promotion"] == Decimal("20000.00")
    overview = {row["key"]: row["value"] for section in period["overview"] for row in section["rows"]}
    assert overview["promotion"] == Decimal("20000.00")

    exported = client.get("/api/v1/sales/export/")
    assert exported.status_code == 200
    sheet = load_workbook(BytesIO(exported.content)).active
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    header = next(row for row in rows if "Aksiya" in row)
    receipt = next(row for row in rows if row[0] == Sale.objects.get().receipt_number)
    assert receipt[header.index("Aksiya")] == 20000 and receipt[header.index("Chek summasi")] == 60000
    lines = client.get("/api/v1/sales/export/", {"lines": "1"})
    sheet = load_workbook(BytesIO(lines.content)).active
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    header = next(row for row in rows if "Aksiya" in row)
    assert sorted(row[header.index("Aksiya")] for row in rows if row[0] == Sale.objects.get().receipt_number) == [10000, 10000]


def test_sale_message_on_telegram_names_the_promotion(tenant, owner, apples, monkeypatch):
    from apps.tg_bot.models import TelegramContact

    owner.phone_number = "+998901112288"
    owner.save(update_fields=["phone_number"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="778")
    tenant.notify_on_sale = True
    tenant.save(update_fields=["notify_on_sale"])
    sent = []
    monkeypatch.setattr("apps.sales.tasks.send_async_telegram_message_task.delay", lambda *args, **kwargs: sent.append(args))
    percent(tenant, owner, 10)
    client = client_for(owner, tenant)
    sell(client, line(apples, 2, "10000"), claim=quote(client, (apples, 2, "10000"))["claim"])
    assert notify_sale_task(Sale.objects.get().pk) is True
    assert f"Aksiya: {format_money(Decimal('2000'), 'UZS')}" in sent[-1][1]


# --- Managing promotions -----------------------------------------------------------------


def test_owner_manages_promotions_and_every_change_is_audited(tenant, owner, apples, honey):
    client = client_for(owner, tenant)
    created = client.post(PROMOTIONS, {
        "name": "Asal haftaligi", "kind": "percent", "percent": "15", "scope": "products", "variants": [honey.pk],
        "starts_on": str(event_clock.localdate()), "min_total": "30000",
    }, format="json")
    assert created.status_code == 201, created.data
    data = created.data
    assert data["status"] == "running" and data["variants"] == [{"id": honey.pk, "name": "Asal"}]
    assert data["text"] == "15% chegirma tanlangan tovarlarga, chek 30 000 so‘mdan oshsa"
    pk = data["id"]
    changed = client.patch(f"{PROMOTIONS}{pk}/", {"percent": "12.5", "is_active": False}, format="json")
    assert changed.status_code == 200, changed.data
    assert changed.data["percent"] == "12.50" and changed.data["status"] == "stopped"
    # Switching the kind drops the other kind's fields.
    switched = client.patch(f"{PROMOTIONS}{pk}/", {
        "kind": "gift", "buy_variant": apples.pk, "buy_quantity": 2, "gift_variant": apples.pk, "gift_quantity": 1,
    }, format="json")
    assert switched.status_code == 200, switched.data
    row = Promotion.objects.get()
    assert (row.percent, row.min_total, row.scope, list(row.variants.all())) == (None, None, "all", [])
    assert [row["status"] for row in client.get(PROMOTIONS).data] == ["stopped"]
    assert client.get(PROMOTIONS, {"holat": "running"}).data == []
    logs = AuditLog.objects.filter(action=AuditAction.PROMOTION_CHANGE).order_by("pk")
    assert [log.description for log in logs][:2] == [
        "Aksiya yaratildi: «Asal haftaligi»", "Aksiya o‘zgartirildi: «Asal haftaligi» — holati, foiz",
    ]
    assert logs[1].changes["percent"] == {"old": "15.00", "new": "12.50"}
    assert client.delete(f"{PROMOTIONS}{pk}/").status_code == 204
    assert not Promotion.objects.exists()
    last = AuditLog.objects.filter(action=AuditAction.PROMOTION_CHANGE).order_by("pk").last()
    assert last.description == "Aksiya o‘chirildi: «Asal haftaligi»"


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"name": "A", "kind": "percent"}, "foizi"),
        ({"name": "A", "kind": "percent", "percent": "10", "scope": "category"}, "Kategoriyani"),
        ({"name": "A", "kind": "percent", "percent": "10", "scope": "products", "variants": []}, "tovarlarni tanlang"),
        ({"name": "A", "kind": "gift", "buy_quantity": 1, "gift_quantity": 1}, "Olinadigan tovarni tanlang"),
        ({"name": "A", "kind": "percent", "percent": "10", "starts_on": "2026-12-10", "ends_on": "2026-12-01"}, "Tugash sanasi"),
    ],
)
def test_impossible_promotions_are_refused(tenant, owner, body, message):
    response = client_for(owner, tenant).post(PROMOTIONS, body, format="json")
    assert response.status_code == 400
    assert message in str(response.data)


def test_promotions_need_their_own_permission_and_stay_in_their_shop(tenant, owner, apples):
    cashier = staff_with(tenant, "sales.add_sale")
    assert client_for(cashier, tenant).get(PROMOTIONS).status_code == 403
    assert client_for(cashier, tenant).get(TILL).status_code == 200
    manager = staff_with(tenant, "sales.manage_promotions")
    assert client_for(manager, tenant).post(PROMOTIONS, {"name": "A", "kind": "percent", "percent": "5"}, format="json").status_code == 201
    other = ProductVariantFactory()
    refused = client_for(owner, tenant).post(PROMOTIONS, {
        "name": "B", "kind": "gift", "buy_variant": other.pk, "buy_quantity": 1, "gift_variant": apples.pk, "gift_quantity": 1,
    }, format="json")
    assert refused.status_code == 400 and "topilmadi" in refused.data["detail"]


def test_a_used_promotion_is_stopped_not_deleted_and_shows_its_results(tenant, owner, apples):
    promotion = gift(tenant, owner, apples, 2, apples, 1)
    client = client_for(owner, tenant)
    for _ in range(2):
        sell(client, line(apples, 3, "10000"), claim=quote(client, (apples, 3, "10000"))["claim"])
    listed = client.get(f"{PROMOTIONS}{promotion.pk}/").data
    assert listed["stats"] == {"receipts": 2, "off": "20000.00", "free_quantity": "2.000"}
    refused = client.delete(f"{PROMOTIONS}{promotion.pk}/")
    assert refused.status_code == 400 and "to‘xtating" in refused.data["detail"]
    with pytest.raises(PromotionServiceError):
        PromotionService.delete(promotion, actor=owner)


def test_too_many_running_promotions_are_refused(tenant, owner, monkeypatch):
    monkeypatch.setattr(promos, "MAX_RUNNING", 2)
    percent(tenant, owner, 1)
    percent(tenant, owner, 2)
    with pytest.raises(PromotionServiceError, match="ko‘pi bilan 2 ta"):
        percent(tenant, owner, 3)
    percent(tenant, owner, 4, is_active=False)  # a stopped one does not count


# --- The offline desktop register --------------------------------------------------------


def test_promotions_travel_in_the_policy_and_inside_rows_the_desktop_already_copies(tenant, owner, apples):
    assert "sales.promotion" not in LABELS
    today = event_clock.localdate()
    running = percent(tenant, owner, 10, name="Hozir")
    soon = percent(tenant, owner, 20, starts_on=today + timedelta(days=5), name="Tez orada")
    percent(tenant, owner, 30, starts_on=today + timedelta(days=60), name="Ancha keyin")
    percent(tenant, owner, 40, is_active=False, name="To‘xtagan")
    client = APIClient()
    client.force_authenticate(owner)
    device = SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )
    snapshot = client.get(f"/api/v1/sync/snapshot/?device_id={device.pk}")
    assert snapshot.status_code == 200
    policy = snapshot.data["pos_policy"]
    assert [row["id"] for row in policy["promotions"]] == [running.pk, soon.pk]

    tills = client_for(owner, tenant)
    sell(tills, line(apples, 1, "10000"), claim=quote(tills, (apples, 1, "10000"))["claim"])
    rows = {row["model"]: row["fields"] for row in export_snapshot(tenant)["rows"] if row["model"] in ("sales.sale", "sales.saleitem")}
    assert rows["sales.sale"]["receipt_snapshot"]["promotion"]["amount"] == "1000.00"
    assert rows["sales.saleitem"]["product_snapshot"]["promotion"]["off"] == "1000.00"

    # The register counts with what the cloud sent, even after the rows changed in the cloud.
    with override_settings(DESKTOP_MODE=True):
        set_state("pos_policy", policy)
        Promotion.objects.all().delete()
        assert [rule.id for rule in promos.running_rules(tenant)] == [running.pk]
        assert [rule.id for rule in promos.running_rules(tenant, today + timedelta(days=5))] == [running.pk, soon.pk]
        set_state("pos_policy", {"max_discount_percent": "10", "promotions": [{"kind": "buzuq"}, "x"]})
        assert promos.running_rules(tenant) == []


def test_cloud_records_a_desktop_sales_claim_as_it_was(tenant, owner, apples):
    # The promotion ended in the cloud before the register's sale arrived: the receipt keeps it.
    cashier = staff_with(tenant, "sales.add_sale")
    claim = [{"promotion": 77, "name": "Kassadagi aksiya", "kind": "percent", "variant": apples.pk, "off": "1500.00",
              "free_quantity": None, "percent": "15"}]
    token = replaying.set(True)
    try:
        sales = SaleService.create_sale(
            tenant=tenant, user=cashier, promotions=claim,
            items_data=[{"product_variant_id": apples.pk, "quantity": Decimal("1"), "unit_price": Decimal("10000")}],
        )
        assert sales[0].total_amount == Decimal("8500.00")
        assert sales[0].receipt_snapshot["promotion"]["items"][0]["id"] == 77
        for broken in (
            [{**claim[0], "off": "10000.01"}],
            [{**claim[0], "variant": apples.pk + 999}],
            [{**claim[0], "kind": "lottery"}],
            [{**claim[0], "kind": "gift", "free_quantity": "2"}],
        ):
            with pytest.raises(SaleServiceError):
                SaleService.create_sale(
                    tenant=tenant, user=cashier, promotions=broken,
                    items_data=[{"product_variant_id": apples.pk, "quantity": Decimal("1"), "unit_price": Decimal("10000")}],
                )
    finally:
        replaying.reset(token)


@override_settings(DEBUG=True)
def test_replayed_desktop_sale_with_a_promotion_matches_the_registers_totals(tenant, owner, apples):
    device = SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )
    ticket = signing.dumps(
        {"device_id": str(device.pk), "user_id": owner.pk, "token_version": owner.token_version},
        salt="ilbi-offline-actor", compress=True,
    )
    from apps.cashbox.models import CashShift

    shift = CashShift.objects.get(tenant=tenant, closed_at__isnull=True)
    claim = [{"promotion": 5, "name": "2 + 1", "kind": "gift", "variant": apples.pk, "off": "10000.00",
              "free_quantity": "1", "percent": None}]
    payload = {
        "id": str(uuid4()), "path": "sales/", "method": "POST", "dependencies": [], "actor_ticket": ticket,
        "occurred_at": timezone.now().isoformat(),
        "body": {"items": [line(apples, 3, "10000")], "payment_type": "cash", "promotions": claim},
        "created": [
            {"model": "sales.sale", "id": LOCAL_ID_START, "fields": {
                "receipt_number": f"O{device.id.hex[:6]}-20261207-0001", "public_token": "C" * 48,
                "total_amount": "20000.00", "shift_id": shift.pk,
            }},
            {"model": "sales.saleitem", "id": LOCAL_ID_START + 1, "fields": {
                "unit_price": "10000.00", "quantity": "3.000", "total_price": "20000.00",
                "net_amount": "20000.00", "tax_amount": "0.00",
            }},
        ],
    }
    result = apply_operation(owner, device.pk, payload)
    sale = Sale.objects.get(pk=result["id_map"][str(LOCAL_ID_START)])
    assert sale.total_amount == Decimal("20000.00")
    assert sale.receipt_snapshot["promotion"]["items"][0]["free_quantity"] == "1"
