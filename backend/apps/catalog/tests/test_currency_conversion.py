"""Moving a category's goods to the other currency at a rate: prices, cost, history, audit."""

from decimal import Decimal as D

import pytest
from rest_framework.test import APIClient

from apps.catalog.models import Category, PriceChange, ProductVariant, VariantCard
from apps.core.models import AuditAction, AuditLog
from apps.inventory.models import Stock, StockBatch, StockMovement
from apps.inventory.services import StockService
from tests.factories import CategoryFactory, EmployeeFactory, ProductVariantFactory, SaleItemFactory, StaffFactory

pytestmark = pytest.mark.django_db
URL = "/api/v1/catalog/currency-conversion/{}/"


@pytest.fixture
def client(owner, tenant):
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


@pytest.fixture
def dollars(tenant):
    return CategoryFactory(tenant=tenant, name="Boshqa", currency="USD")


def make(tenant, category, name, *, price="8", minimum="0", partner="6", cost=None, owner=None):
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category=category, product__name=name,
        price_recommended=D(price), price_min=D(minimum), price_partner=D(partner),
    )
    if cost is not None:
        StockService.intake(tenant=tenant, product_variant=variant, quantity=D("3"), cost_price=D(cost), created_by=owner)
    return variant


def test_preview_then_convert_moves_prices_cost_and_history_at_the_rate(client, tenant, owner, dollars):
    block = make(tenant, dollars, "12v 10a blokpitanya", cost="4", owner=owner)
    child = CategoryFactory(tenant=tenant, name="Kamera", parent=dollars, currency="USD")
    camera = make(tenant, child, "Kamera 4G", price="48", minimum="45", partner="41")
    PriceChange.objects.create(tenant=tenant, product_variant=block, source="import", new_partner=D("6"), new_min=D("0"),
                               new_recommended=D("8"), cost_price=D("4"))
    VariantCard.objects.create(tenant=tenant, product_variant=camera, price_transfer=D("40"))

    preview = client.get(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050"})
    assert preview.status_code == 200, preview.data
    assert preview.data["variants"] == 2 and preview.data["in_stock"] == 1
    assert preview.data["stock_value"] == "12.00" and preview.data["stock_value_after"] == "144600.00"
    assert preview.data["blockers"] == []
    assert ProductVariant.objects.get(pk=block.pk).price_recommended == D("8.00"), "a preview changes nothing"

    done = client.post(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050", "expected_variants": 2,
                                                "reason": "Eski dasturdagidek so‘mda sotish"}, format="json")
    assert done.status_code == 200, done.data
    block.refresh_from_db()
    camera.refresh_from_db()
    assert (block.price_recommended, block.price_partner, block.price_min) == (D("96400.00"), D("72300.00"), D("0.00"))
    assert camera.price_recommended == D("578400.00")
    assert block.currency == "UZS" and camera.currency == "UZS"
    assert set(Category.objects.filter(pk__in=[dollars.pk, child.pk]).values_list("currency", flat=True)) == {"UZS"}
    assert StockBatch.objects.get(product_variant=block).cost_price == D("48200.00")
    assert Stock.objects.get(product_variant=block).last_cost_price == D("48200.00")
    assert StockMovement.objects.get(product_variant=block).cost_price == D("48200.00")
    history = PriceChange.objects.get(product_variant=block)
    assert (history.new_recommended, history.cost_price) == (D("96400.00"), D("48200.00"))
    assert VariantCard.objects.get(product_variant=camera).price_transfer == D("482000.00")
    assert done.data["stock_value_after"] == "144600.00" and done.data["cards"] == 1
    log = AuditLog.objects.get(tenant=tenant, action=AuditAction.CATALOG_UPDATE, target_model="Category")
    assert log.changes["operation"] == "currency_conversion" and log.changes["rate"] == "12050"
    assert "USD → UZS" in log.description

    # Back to dollars divides; the same currency again is refused.
    assert client.post(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050", "expected_variants": 2}, format="json").status_code == 400
    back = client.post(URL.format(dollars.pk), {"currency": "USD", "rate": "12050", "expected_variants": 2}, format="json")
    assert back.status_code == 200, back.data
    block.refresh_from_db()
    assert block.price_recommended == D("8.00")


def test_sold_goods_and_changed_lists_are_refused_and_nothing_moves(client, tenant, owner, dollars):
    sold = make(tenant, dollars, "Telefon", price="144", cost="135", owner=owner)
    make(tenant, dollars, "Kabel", price="2")
    SaleItemFactory(sale__tenant=tenant, product_variant=sold)

    preview = client.get(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050"})
    assert preview.data["blockers"] == [{"reason": "sotilgan (chek yoki B2B)", "count": 1, "examples": ["Telefon"]}]
    refused = client.post(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050", "expected_variants": 2}, format="json")
    assert refused.status_code == 400 and "sotilgan" in refused.data["detail"]
    assert client.post(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050", "expected_variants": 5}, format="json").status_code == 400
    sold.refresh_from_db()
    assert sold.price_recommended == D("144.00") and sold.currency == "USD"
    assert StockBatch.objects.get(product_variant=sold).cost_price == D("135.00")


def test_rules_for_rate_subcategory_and_who_may_do_it(client, tenant, dollars):
    child = CategoryFactory(tenant=tenant, name="Ichki", parent=dollars, currency="USD")
    assert client.get(URL.format(child.pk), {"currency": "UZS", "rate": "12050"}).status_code == 400
    for rate in ("0", "-5", "abc", "12050.1234567"):
        assert client.get(URL.format(dollars.pk), {"currency": "UZS", "rate": rate}).status_code == 400, rate
    assert client.get(URL.format(dollars.pk), {"currency": "UZS", "rate": "12 050,5"}).data["rate"] == "12050.5"

    cashier = APIClient()
    user = StaffFactory()
    EmployeeFactory(user=user, tenant=tenant, is_active=True)
    cashier.force_authenticate(user)
    cashier.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    assert cashier.get(URL.format(dollars.pk), {"currency": "UZS", "rate": "12050"}).status_code == 403

    stranger = CategoryFactory(currency="USD")
    assert client.get(URL.format(stranger.pk), {"currency": "UZS", "rate": "12050"}).status_code == 404
