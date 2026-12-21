"""«Ombor» lists every goods card «Savdo» and «Katalog» show, before its first intake too."""

import importlib
from decimal import Decimal
from types import SimpleNamespace

import pytest
from django.apps import apps as django_apps
from django.db import connection
from rest_framework.test import APIClient

from apps.catalog.models import VariantBarcode
from apps.catalog.services.product_service import ProductService
from apps.inventory.models import Stock
from apps.inventory.services.stock_service import StockService
from tests.factories import CategoryFactory, ProductVariantFactory

pytestmark = pytest.mark.django_db

STOCK_URL = "/api/v1/inventory/stock/"


def listed(client, **params):
    response = client.get(STOCK_URL, params)
    assert response.status_code == 200, response.content
    return {row["product_variant"]: row for row in response.json()}


@pytest.fixture
def client(tenant):
    api = APIClient()
    api.force_authenticate(user=tenant.owner)
    return api


def new_card(tenant, name="Zaryadka"):
    product = ProductService.create(
        tenant=tenant, name=name, category=CategoryFactory(tenant=tenant),
        price_partner=Decimal("9000"), price_min=Decimal("10000"), price_recommended=Decimal("12000"),
    )
    return product.variants.get()


def test_a_new_card_is_in_the_warehouse_at_zero_before_any_intake(client, tenant):
    variant = new_card(tenant)
    second = ProductService.add_variant(
        product=variant.product, name="Qora", price_partner=Decimal("9000"),
        price_min=Decimal("10000"), price_recommended=Decimal("12000"),
    )

    rows = listed(client)

    assert Decimal(rows[variant.id]["quantity"]) == 0
    assert Decimal(rows[second.id]["quantity"]) == 0
    assert set(Stock.objects.filter(tenant=tenant).values_list("product_variant_id", flat=True)) == {
        variant.id, second.id,
    }


def test_the_first_intake_fills_the_open_row(client, tenant):
    variant = new_card(tenant)
    StockService.apply_movement(
        tenant=tenant, product_variant=variant, type="kirim", quantity=Decimal("5"),
        direction="in", created_by=tenant.owner, cost_price=Decimal("9000"),
    )

    assert Stock.objects.filter(product_variant=variant).count() == 1
    assert Decimal(listed(client)[variant.id]["quantity"]) == 5


def test_restoring_an_archived_card_brings_it_back_to_the_warehouse(client, tenant):
    variant = ProductVariantFactory(product__category__tenant=tenant, is_active=False)
    assert variant.id not in listed(client)

    ProductService.unarchive_variant(variant)

    assert Decimal(listed(client)[variant.id]["quantity"]) == 0


def test_migration_opens_a_row_for_every_active_card_made_earlier(client, tenant):
    earlier = ProductVariantFactory(product__category__tenant=tenant)
    archived = ProductVariantFactory(product__category__tenant=tenant, is_active=False)
    stocked = ProductVariantFactory(product__category__tenant=tenant)
    Stock.objects.create(tenant=tenant, product_variant=stocked, quantity=Decimal("3"))
    assert earlier.id not in listed(client)

    migration = importlib.import_module("apps.inventory.migrations.0027_stock_row_for_every_card")
    migration.open_missing_stock(django_apps, SimpleNamespace(connection=connection))
    migration.open_missing_stock(django_apps, SimpleNamespace(connection=connection))

    rows = listed(client)
    assert Decimal(rows[earlier.id]["quantity"]) == 0
    assert archived.id not in rows
    assert Decimal(rows[stocked.id]["quantity"]) == 3
    assert Stock.objects.filter(product_variant=earlier).get().tenant_id == tenant.id


def test_warehouse_search_finds_an_extra_barcode(client, tenant):
    variant = new_card(tenant)
    other = new_card(tenant, name="Kabel")
    VariantBarcode.objects.create(tenant=tenant, product_variant=variant, barcode="4780001112223")

    rows = listed(client, search="0001112")

    assert variant.id in rows
    assert other.id not in rows
