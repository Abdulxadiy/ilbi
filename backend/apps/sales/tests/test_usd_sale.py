"""The till's USD sale: so'm goods sold in dollars at the shop's rate, recorded as dollars."""

from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.cashbox.services.cashbox_service import CashboxService
from apps.desktop_sync.protocol import replaying
from apps.inventory.models import Stock
from apps.permissions.models import Permission
from apps.sales.models import Sale, SaleItem
from apps.sales.services import SaleService
from apps.sales.services.sale_service import SaleServiceError
from apps.inventory.services import StockService
from tests.factories import CategoryFactory, CounterpartyFactory, EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"
SETTINGS = "/api/v1/sales/pos-settings/"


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


@pytest.fixture
def shop(tenant, owner):
    tenant.usd_rate = Decimal("12500.00")
    tenant.auto_usd_rate = False
    tenant.save(update_fields=["usd_rate", "auto_usd_rate"])
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category__tenant=tenant, product__name="Zaryadka",
        price_recommended=Decimal("100000.00"), price_min=Decimal("90000.00"), price_partner=Decimal("80000.00"),
    )
    StockService.intake(tenant=tenant, product_variant=variant, quantity=Decimal("10"), cost_price=Decimal("50000"), created_by=owner)
    return variant


def usd_body(variant, quantity, price, **extra):
    return {
        "items": [{"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": str(price)}],
        "payment_type": "cash", "currency": "USD", "usd_rate": "12500", **extra,
    }


def test_a_usd_sale_is_recorded_in_dollars_at_the_rate(tenant, owner, shop):
    done = client_for(owner, tenant).post(SALES, usd_body(shop, 3, "8.00"), format="json")
    assert done.status_code == 201, done.data
    sale = Sale.objects.get()
    assert (sale.currency, sale.total_amount, sale.payment_type) == ("USD", Decimal("24.00"), "cash")
    assert sale.receipt_snapshot["usd_sale"] == {"rate": "12500.00"}
    item = SaleItem.objects.get()
    # Cost and the partner price follow the receipt's currency, so profit is counted in dollars.
    assert (item.unit_price, item.cost_price, item.original_partner_price) == (Decimal("8.00"), Decimal("4.00"), Decimal("6.40"))
    assert Stock.objects.get(product_variant=shop).quantity == Decimal("7")
    status = CashboxService.get_current_shift_status(tenant)
    assert (status["total_sale_cash_usd"], status["total_sale_cash_uzs"]) == (Decimal("24.00"), Decimal("0.00"))
    # The catalog keeps its so'm prices.
    shop.refresh_from_db()
    assert shop.currency == "UZS" and shop.price_recommended == Decimal("100000.00")


def test_without_a_price_the_line_takes_the_converted_catalog_price(tenant, owner, shop):
    sales = SaleService.create_sale(
        tenant=tenant, user=owner, sale_currency="USD", usd_rate=Decimal("12500"),
        items_data=[{"product_variant_id": shop.pk, "quantity": Decimal("1")}],
    )
    assert sales[0].total_amount == Decimal("8.00")
    partner = SaleService.create_sale(
        tenant=tenant, user=owner, sale_currency="USD", usd_rate=Decimal("12500"), is_partner_sale=True,
        items_data=[{"product_variant_id": shop.pk, "quantity": Decimal("1")}],
    )
    assert partner[0].total_amount == Decimal("6.40")


def test_credit_goes_to_the_customers_dollar_debt_and_a_void_takes_it_back(tenant, owner, shop):
    customer = CounterpartyFactory(tenant=tenant, name="Aziz aka")
    client = client_for(owner, tenant)
    done = client.post(SALES, usd_body(shop, 2, "7.50", payment_type="debt", counterparty_id=customer.pk), format="json")
    assert done.status_code == 201, done.data
    customer.refresh_from_db()
    assert (customer.debt_balance_usd, customer.debt_balance_uzs) == (Decimal("15.00"), Decimal("0.00"))
    sale = Sale.objects.get()
    voided = client.post(f"/api/v1/sales/{sale.pk}/void/", {"reason": "Xato"}, format="json")
    assert voided.status_code == 200, voided.data
    customer.refresh_from_db()
    assert customer.debt_balance_usd == Decimal("0.00")
    assert Stock.objects.get(product_variant=shop).quantity == Decimal("10")


def test_a_mixed_usd_payment_adds_up_in_dollars(tenant, owner, shop):
    body = usd_body(shop, 1, "8.00", payment_type="mixed", payments={"cash": "5.00", "card": "3.00"})
    done = client_for(owner, tenant).post(SALES, body, format="json")
    assert done.status_code == 201, done.data
    status = CashboxService.get_current_shift_status(tenant)
    assert (status["total_sale_cash_usd"], status["total_sale_card_usd"]) == (Decimal("5.00"), Decimal("3.00"))


def test_the_rate_must_be_the_shops_and_staff_need_the_permission(tenant, owner, shop):
    client = client_for(owner, tenant)
    stale = client.post(SALES, {**usd_body(shop, 1, "8.00"), "usd_rate": "12800"}, format="json")
    assert stale.status_code == 400 and "kursi o‘zgardi" in stale.data["detail"]
    missing = client.post(SALES, {**usd_body(shop, 1, "8.00"), "usd_rate": None}, format="json")
    assert missing.status_code == 400 and "usd_rate" in missing.data

    cashier = staff_with(tenant, "sales.add_sale")
    refused = client_for(cashier, tenant).post(SALES, usd_body(shop, 1, "8.00"), format="json")
    assert refused.status_code == 400 and "ruxsatingiz yo‘q" in refused.data["detail"]
    assert client_for(cashier, tenant).get(SETTINGS).data["can_sell_in_usd"] is False
    seller = staff_with(tenant, "sales.add_sale", "sales.sell_in_usd")
    assert client_for(seller, tenant).get(SETTINGS).data["can_sell_in_usd"] is True
    assert client_for(seller, tenant).post(SALES, usd_body(shop, 1, "8.00"), format="json").status_code == 201
    assert Sale.objects.count() == 1


def test_points_promotions_and_shop_to_shop_stay_in_soum(tenant, owner, shop):
    with pytest.raises(SaleServiceError, match="aksiyalar"):
        SaleService.create_sale(
            tenant=tenant, user=owner, sale_currency="USD", usd_rate=Decimal("12500"),
            items_data=[{"product_variant_id": shop.pk, "quantity": Decimal("1")}],
            promotions=[{"promotion": 1, "variant": shop.pk, "kind": "percent", "off": "1.00", "percent": "10"}],
        )
    customer = CounterpartyFactory(tenant=tenant, name="Bonusli")
    with pytest.raises(SaleServiceError, match="bonus"):
        SaleService.create_sale(
            tenant=tenant, user=owner, sale_currency="USD", usd_rate=Decimal("12500"), counterparty=customer,
            items_data=[{"product_variant_id": shop.pk, "quantity": Decimal("1")}],
            payment_type="mixed", payment_parts={"cash": "4.00", "bonus": "4.00"},
        )
    assert not Sale.objects.exists()


def test_dollar_goods_always_sell_in_dollars_with_or_without_the_mode(tenant, owner, shop):
    dollars = CategoryFactory(tenant=tenant, currency="USD")
    camera = ProductVariantFactory(tenant=tenant, product__tenant=tenant, product__category=dollars, price_recommended=Decimal("48.00"))
    StockService.intake(tenant=tenant, product_variant=camera, quantity=Decimal("4"), cost_price=Decimal("30"), created_by=owner)
    # Without the mode and without its permission: the dollar goods make a dollar receipt.
    cashier = staff_with(tenant, "sales.add_sale")
    alone = SaleService.create_sale(tenant=tenant, user=cashier, items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")}])
    assert [(sale.currency, sale.total_amount) for sale in alone] == [("USD", Decimal("48.00"))]
    assert "usd_sale" not in alone[0].receipt_snapshot
    both = SaleService.create_sale(
        tenant=tenant, user=cashier,
        items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")}, {"product_variant_id": shop.pk, "quantity": Decimal("1")}],
    )
    assert sorted((sale.currency, sale.total_amount) for sale in both) == [("USD", Decimal("48.00")), ("UZS", Decimal("100000.00"))]
    with pytest.raises(SaleServiceError, match="Aralash to‘lov bitta valyutadagi"):
        SaleService.create_sale(
            tenant=tenant, user=owner, payment_type="mixed", payment_parts={"cash": "50000", "card": "50000"},
            items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")}, {"product_variant_id": shop.pk, "quantity": Decimal("1")}],
        )
    with pytest.raises(SaleServiceError, match="Chek chegirmasi bitta valyutadagi"):
        SaleService.create_sale(
            tenant=tenant, user=owner, discount={"kind": "percent", "value": "10"},
            items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")}, {"product_variant_id": shop.pk, "quantity": Decimal("1")}],
        )
    discounted = SaleService.create_sale(
        tenant=tenant, user=owner,
        items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1"), "discount": {"kind": "amount", "value": "3"}},
                    {"product_variant_id": shop.pk, "quantity": Decimal("1")}],
    )
    assert sorted((sale.currency, sale.total_amount) for sale in discounted) == [("USD", Decimal("45.00")), ("UZS", Decimal("100000.00"))]
    customer = CounterpartyFactory(tenant=tenant, name="Ballari bor")
    with pytest.raises(SaleServiceError, match="Bonus ball faqat so‘mdagi"):
        SaleService.create_sale(
            tenant=tenant, user=owner, counterparty=customer, payment_type="mixed", payment_parts={"cash": "40.00", "bonus": "8.00"},
            items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")}],
        )
    # With the mode on: one dollar receipt; the dollar goods keep their price, the so'm goods convert.
    sales = SaleService.create_sale(
        tenant=tenant, user=owner, sale_currency="USD", usd_rate=Decimal("12500"),
        items_data=[{"product_variant_id": camera.pk, "quantity": Decimal("1")},
                    {"product_variant_id": shop.pk, "quantity": Decimal("1")}],
    )
    assert len(sales) == 1 and sales[0].total_amount == Decimal("56.00")
    costs = {variant: cost for variant, cost in SaleItem.objects.filter(sale=sales[0]).values_list("product_variant_id", "cost_price")}
    assert costs == {camera.pk: Decimal("30.00"), shop.pk: Decimal("4.00")}
    camera.refresh_from_db()
    assert camera.currency == "USD" and camera.price_recommended == Decimal("48.00")


def test_a_queued_desktop_sale_keeps_the_rate_it_was_rung_up_at(tenant, owner, shop):
    cashier = staff_with(tenant, "sales.add_sale")
    token = replaying.set(True)
    try:
        sales = SaleService.create_sale(
            tenant=tenant, user=cashier, sale_currency="USD", usd_rate=Decimal("12000"),
            items_data=[{"product_variant_id": shop.pk, "quantity": Decimal("1"), "unit_price": Decimal("8.33")}],
        )
    finally:
        replaying.reset(token)
    assert sales[0].receipt_snapshot["usd_sale"] == {"rate": "12000.00"}
    assert SaleItem.objects.get().cost_price == Decimal("4.17")


def test_a_soum_sale_hashes_as_before_and_the_currency_is_part_of_the_cart(tenant, owner, shop):
    client = client_for(owner, tenant)
    body = {"items": [{"product_variant_id": shop.pk, "quantity": "1", "unit_price": "100000"}], "payment_type": "cash",
            "idempotency_key": "usd-1"}
    assert client.post(SALES, body, format="json").status_code == 201
    as_usd = client.post(SALES, {**body, "items": [{**body["items"][0], "unit_price": "8"}], "currency": "USD", "usd_rate": "12500"}, format="json")
    assert as_usd.status_code == 400 and "Idempotency" in as_usd.data["detail"]


def test_one_request_with_both_currencies_saves_two_receipts_under_one_key(tenant, owner, shop):
    dollars = CategoryFactory(tenant=tenant, currency="USD")
    camera = ProductVariantFactory(tenant=tenant, product__tenant=tenant, product__category=dollars, price_recommended=Decimal("48.00"))
    StockService.intake(tenant=tenant, product_variant=camera, quantity=Decimal("4"), cost_price=Decimal("30"), created_by=owner)
    client = client_for(owner, tenant)
    body = {
        "items": [{"product_variant_id": camera.pk, "quantity": "1"}, {"product_variant_id": shop.pk, "quantity": "2"}],
        "payment_type": "cash", "idempotency_key": "ikki-valyuta",
    }
    saved = client.post(SALES, body, format="json")
    assert saved.status_code == 201, saved.data
    assert [(sale["currency"], sale["total_amount"]) for sale in saved.data] == [("UZS", "200000.00"), ("USD", "48.00")]
    assert len({sale["receipt_number"] for sale in saved.data}) == 2

    # The same request again (the answer was lost): the same two receipts, nothing sold twice.
    again = client.post(SALES, body, format="json")
    assert [sale["id"] for sale in again.data] == [sale["id"] for sale in saved.data]
    assert Sale.objects.filter(tenant=tenant).count() == 2
    assert Stock.objects.get(product_variant=camera).quantity == Decimal("3")
    assert Stock.objects.get(product_variant=shop).quantity == Decimal("8")

    # Another cart may not take the key, whichever currency it is in.
    other = client.post(SALES, {**body, "items": body["items"][:1]}, format="json")
    assert other.status_code == 400
    assert Sale.objects.filter(tenant=tenant).count() == 2


def test_a_usd_receipt_names_its_money_in_dollars_when_it_refuses(tenant, owner, shop):
    client = client_for(owner, tenant)
    discounted = usd_body(shop, 1, "8.00", discount={"kind": "amount", "value": "9.00"})
    refused = client.post(SALES, discounted, format="json")
    assert refused.status_code == 400
    assert "$8.00" in refused.data["detail"] and "so‘m" not in refused.data["detail"]
    split = client.post(
        SALES, usd_body(shop, 1, "8.00", payment_type="mixed", payments={"cash": "3.00", "card": "4.00"}), format="json",
    )
    assert split.status_code == 400
    assert "$7.00" in split.data["detail"] and "$8.00" in split.data["detail"]
    assert not Sale.objects.exists()


def test_a_shortage_is_told_in_uzbek_with_the_goods_name(tenant, owner, shop):
    client = client_for(owner, tenant)
    short = client.post(SALES, {"items": [{"product_variant_id": shop.pk, "quantity": "11"}], "payment_type": "cash"}, format="json")
    assert short.status_code == 400
    assert "Zaryadka" in short.data["detail"] and "mavjud: 10, so'ralgan: 11." in short.data["detail"]
    adjusted = client.post(
        "/api/v1/inventory/adjust/",
        {"product_variant_id": shop.pk, "quantity": "11", "direction": "out", "note": "x"}, format="json",
    )
    assert adjusted.status_code == 400
    assert adjusted.data["detail"].startswith("Zaryadka") and "omborda 10 bor, 11 chiqarilmoqda" in adjusted.data["detail"]
