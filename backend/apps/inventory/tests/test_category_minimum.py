"""A category's minimum stock (owner, 2026-12-22): set on the category form, warns for every
product in it once the stock reaches the limit, and never stops a sale."""

from decimal import Decimal as D

import pytest
from django.test import override_settings
from rest_framework.test import APIClient

from apps.core.models import AuditLog
from apps.desktop_sync.local import get_state, set_state
from apps.inventory.models import CategoryStockNorm
from apps.inventory.services import DeficitService, StockService
from apps.inventory.services.minimum_service import category_minimums, policy, set_category_minimum
from apps.inventory.services.stock_norm_service import StockNormService
from apps.inventory.tests.test_bundles import client_for, staff_with
from apps.sales.models import Sale
from tests.factories import (
    CategoryFactory,
    ProductFactory,
    ProductVariantFactory,
    SaleFactory,
    SaleItemFactory,
)

pytestmark = pytest.mark.django_db

CATEGORIES = "/api/v1/catalog/categories/"


@pytest.fixture
def client(tenant):
    client = APIClient()
    client.force_authenticate(tenant.owner)
    return client


@pytest.fixture
def drinks(tenant):
    category = CategoryFactory(tenant=tenant, name="Ichimliklar")
    set_category_minimum(category, D("10"), actor=tenant.owner)
    return category


def goods(tenant, category, name, stock=None, sold=None):
    variant = ProductVariantFactory(
        tenant=tenant, product=ProductFactory(tenant=tenant, category=category, name=name), name="Standart"
    )
    if stock is not None:
        StockService.intake(
            tenant=tenant, product_variant=variant, quantity=D(stock), cost_price=D("1"), created_by=tenant.owner
        )
    if sold is not None:
        SaleItemFactory(
            sale=SaleFactory(tenant=tenant, status=Sale.STATUS_COMPLETED), product_variant=variant, quantity=D(sold)
        )
    return variant


def short(tenant):
    return {row["product_name"]: row for row in DeficitService.get_deficit_variants(tenant)}


class TestCategoryForm:
    def test_the_field_is_optional_and_can_be_changed_and_removed(self, client, tenant):
        plain = client.post(CATEGORIES, {"name": "Non"}, format="json")
        assert (plain.status_code, plain.data["min_quantity"]) == (201, None)

        created = client.post(CATEGORIES, {"name": "Suv", "min_quantity": "10"}, format="json")
        assert (created.status_code, created.data["min_quantity"]) == (201, "10")
        url = f"{CATEGORIES}{created.data['id']}/"
        assert CategoryStockNorm.objects.get().updated_by == tenant.owner

        # An older app edits the category without knowing the field: the limit stays.
        assert client.patch(url, {"name": "Suvlar"}, format="json").data["min_quantity"] == "10"
        assert client.patch(url, {"min_quantity": "2.5"}, format="json").data["min_quantity"] == "2.5"
        assert client.get(url).data["min_quantity"] == "2.5"
        listed = {row["name"]: row["min_quantity"] for row in client.get(CATEGORIES).json()}
        assert listed == {"Non": None, "Suvlar": "2.5"}

    @pytest.mark.parametrize("empty", [None, "", "0"])
    def test_empty_and_zero_mean_no_limit(self, client, drinks, empty):
        response = client.patch(f"{CATEGORIES}{drinks.pk}/", {"min_quantity": empty}, format="json")
        assert (response.status_code, response.data["min_quantity"]) == (200, None)
        assert not CategoryStockNorm.objects.exists()

    @pytest.mark.parametrize("wrong", ["-1", "o‘n", "1.2345"])
    def test_a_wrong_number_is_refused_at_its_field(self, client, wrong):
        response = client.post(CATEGORIES, {"name": "Suv", "min_quantity": wrong}, format="json")
        assert response.status_code == 400
        assert "min_quantity" in response.data

    def test_history_shows_who_moved_the_limit(self, client, tenant, drinks):
        client.patch(f"{CATEGORIES}{drinks.pk}/", {"min_quantity": "15"}, format="json")
        log = AuditLog.objects.filter(action="catalog_update", target_model="Category").latest("pk")
        assert log.actor == tenant.owner
        assert log.changes == {"min_quantity": {"old": "10", "new": "15"}}

    def test_the_limit_goes_with_the_category(self, client, drinks):
        assert client.delete(f"{CATEGORIES}{drinks.pk}/").status_code == 204
        assert not CategoryStockNorm.objects.exists()

    def test_another_shop_is_untouched(self, client, drinks):
        foreign = CategoryFactory()
        assert client.patch(f"{CATEGORIES}{foreign.pk}/", {"min_quantity": "3"}, format="json").status_code == 404
        assert category_minimums(foreign.tenant_id) == {}


class TestShortageList:
    def test_goods_are_short_once_the_stock_reaches_the_limit(self, tenant, drinks):
        goods(tenant, drinks, "Kola", stock=10)
        goods(tenant, drinks, "Fanta", stock=11, sold=50)
        goods(tenant, drinks, "Pepsi", stock=3, sold=2)
        goods(tenant, drinks, "Hali kelmagan")  # never on the shelf: it has not run low
        goods(tenant, CategoryFactory(tenant=tenant), "Choy", stock=1)

        rows = short(tenant)
        assert set(rows) == {"Kola", "Pepsi"}
        assert rows["Kola"]["rule"] == "category"
        assert (rows["Kola"]["min_quantity"], rows["Kola"]["threshold_stock"]) == (10.0, 10.0)
        assert rows["Kola"]["status_label"] == "Kam qolgan (10 dona, kategoriya chegarasi 10)"

    def test_a_subcategory_follows_its_parent_until_it_has_its_own(self, tenant, drinks):
        child = CategoryFactory(tenant=tenant, parent=drinks)
        goods(tenant, child, "Sharbat", stock=8)
        assert set(short(tenant)) == {"Sharbat"}
        set_category_minimum(child, D("3"), actor=tenant.owner)
        assert short(tenant) == {}

    def test_the_products_own_minimum_comes_first(self, tenant, drinks):
        variant = goods(tenant, drinks, "Kola", stock=8)
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=D("2"))
        assert short(tenant) == {}
        StockNormService.set_norm(tenant, variant.pk, actor=tenant.owner, min_quantity=D("8"))
        assert short(tenant)["Kola"]["rule"] == "minimum"

    def test_a_category_limit_replaces_the_general_rule(self, tenant, drinks):
        set_category_minimum(drinks, D("2"), actor=tenant.owner)
        goods(tenant, drinks, "Kola", stock=4, sold=20)
        assert short(tenant) == {}
        set_category_minimum(drinks, None, actor=tenant.owner)
        assert short(tenant)["Kola"]["rule"] == "general"

    def test_telegram_names_the_limit(self, tenant, drinks):
        goods(tenant, drinks, "Kola", stock=6)
        text = DeficitService.format_telegram_deficit_report(tenant, DeficitService.get_deficit_variants(tenant))
        assert "Kategoriya chegarasi: <code>10 dona</code>" in text
        assert "5+ sotilib, 5 dan kam qolganda" in text


class TestListsCarryTheLimit:
    def test_till_catalog_and_warehouse_rows(self, client, tenant, drinks):
        child = CategoryFactory(tenant=tenant, parent=drinks)
        own = goods(tenant, drinks, "Kola", stock=9)
        inherited = goods(tenant, child, "Sharbat", stock=20)
        free = goods(tenant, CategoryFactory(tenant=tenant), "Choy", stock=1)
        StockNormService.set_norm(tenant, own.pk, actor=tenant.owner, min_quantity=D("4"))
        expected = {own.pk: "4", inherited.pk: "10", free.pk: None}

        variants = client.get("/api/v1/catalog/variants/").json()
        assert {row["id"]: row["min_quantity"] for row in variants} == expected
        stock = client.get("/api/v1/inventory/stock/").json()
        assert {row["product_variant"]: row["min_quantity"] for row in stock} == expected
        products = client.get("/api/v1/catalog/products/").json()
        assert {row["id"]: row["min_quantity"] for product in products for row in product["variants"]} == expected
        assert client.get(f"/api/v1/inventory/stock/{inherited.pk}/").json()["min_quantity"] == "10"

    def test_a_long_list_reads_the_limits_once(self, client, tenant, drinks):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        def queries():
            with CaptureQueriesContext(connection) as captured:
                assert client.get("/api/v1/inventory/stock/").status_code == 200
            return len(captured)

        goods(tenant, drinks, "Kola", stock=9)
        few = queries()
        for index in range(6):
            goods(tenant, drinks, f"Suv {index}", stock=9)
        assert queries() == few

    def test_staff_who_see_the_goods_see_the_limit(self, tenant, drinks):
        goods(tenant, drinks, "Kola", stock=9)
        clerk = client_for(staff_with(tenant, "inventory.view_stock"))
        assert clerk.get("/api/v1/inventory/stock/").json()[0]["min_quantity"] == "10"


def test_low_goods_still_sell_to_the_last_piece(client, tenant, drinks):
    variant = goods(tenant, drinks, "Kola", stock=2)
    body = {
        "items": [{"product_variant_id": variant.pk, "quantity": "2", "unit_price": str(variant.price_recommended)}],
        "payment_type": "cash", "idempotency_key": "oxirgi-ikki-dona",
    }
    assert client.post("/api/v1/sales/", body, format="json").status_code == 201
    variant.stock.refresh_from_db()
    assert variant.stock.quantity == 0


class TestOfflineDesktop:
    def test_the_register_shows_what_the_server_sent(self, tenant, drinks):
        child = CategoryFactory(tenant=tenant, parent=drinks)
        kola, juice = goods(tenant, drinks, "Kola", stock=3), goods(tenant, child, "Sharbat", stock=9)
        StockNormService.set_norm(tenant, kola.pk, actor=tenant.owner, min_quantity=D("1"))
        sent = policy(tenant)
        assert sent == {"stock_minimums": {"goods": {str(kola.pk): "1.000"}, "categories": {str(drinks.pk): "10.000"}}}
        # The desktop's own tables stay empty: they are not in the replica.
        CategoryStockNorm.objects.all().delete()
        with override_settings(DESKTOP_MODE=True):
            assert short(tenant) == {}
            set_state("pos_policy", {"max_discount_percent": "10", **sent})
            assert set(short(tenant)) == {juice.product.name}
            set_state("pos_policy", {"stock_minimums": {"goods": "x", "categories": {"a": "5", str(drinks.pk): "kop"}}})
            assert short(tenant) == {}

    def test_an_offline_edit_answers_at_once_and_leaves_the_rest(self, tenant):
        category = CategoryFactory(tenant=tenant)
        with override_settings(DESKTOP_MODE=True):
            set_state("pos_policy", {"max_discount_percent": "10"})
            set_category_minimum(category, D("7"), actor=tenant.owner)
            assert category_minimums(tenant.pk) == {category.pk: D("7")}
            assert get_state("pos_policy")["max_discount_percent"] == "10"
            set_category_minimum(category, None, actor=tenant.owner)
            assert category_minimums(tenant.pk) == {}
        assert not CategoryStockNorm.objects.exists()

    def test_the_replica_keeps_its_shape(self):
        # Installed desktops refuse a snapshot whose replicated models changed, so the limit
        # must not become a column of Category.
        from apps.catalog.models import Category

        assert "min_quantity" not in {field.name for field in Category._meta.fields}
