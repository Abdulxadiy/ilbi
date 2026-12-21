"""The owner's price system (v2.2.0): Asl narx, Ulgurji 2, Ulgurji 1, Sotuv narxi.

Ulgurji 2 (``price_min``) is seen, set and sold at only with ``catalog.view_wholesale2``; anyone
else gets "0.00" in its place, their writes to it are ignored and no list gives it away.
"""

from decimal import Decimal as D

import pytest
from rest_framework.test import APIClient

from apps.catalog.models import PriceChange, ProductVariant
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from apps.sales.services import SaleService, SaleServiceError
from tests.factories import CategoryFactory, EmployeeFactory, ProductVariantFactory, StaffFactory

pytestmark = pytest.mark.django_db

VARIANTS = "/api/v1/catalog/variants/"
PRODUCTS = "/api/v1/catalog/products/"
PRICES = "/api/v1/catalog/prices/"
HISTORY = "/api/v1/catalog/prices/history/"
REVALUE = "/api/v1/catalog/prices/revalue/"
CONVERT = "/api/v1/catalog/currency-conversion/{}/"


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


BASIC = ("catalog.view_product", "catalog.change_product", "catalog.add_product", "sales.add_sale")


@pytest.fixture
def goods(tenant, owner):
    category = CategoryFactory(tenant=tenant, name="Telefonlar", currency="UZS")
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category=category, product__name="Qopqoq",
        price_recommended=D("12000"), price_partner=D("10000"), price_min=D("9000"),
    )
    StockService.intake(tenant=tenant, product_variant=variant, quantity=D("20"), cost_price=D("7000"), created_by=owner)
    return variant


def test_the_permission_exists_and_cost_has_the_owners_name():
    assert Permission.objects.get(category="catalog", codename="view_wholesale2").name == "Ulgurji 2 narxni ko‘rish"
    assert Permission.objects.get(category="catalog", codename="view_cost_price").name == "Asl narxni ko‘rish"
    assert Permission.objects.filter(category="catalog", codename="convert_currency").exists()


def test_only_those_who_may_see_wholesale2_get_its_value(tenant, owner, goods):
    hidden = client_for(staff_with(tenant, *BASIC), tenant).get(VARIANTS, {"search": "Qopqoq"})
    assert hidden.status_code == 200
    assert hidden.data[0]["price_min"] == "0.00", "installed apps parse the field: a zero, never the value"
    assert hidden.data[0]["price_partner"] == "10000.00" and hidden.data[0]["price_recommended"] == "12000.00"

    seen = client_for(staff_with(tenant, *BASIC, "catalog.view_wholesale2"), tenant).get(VARIANTS, {"search": "Qopqoq"})
    assert seen.data[0]["price_min"] == "9000.00"
    assert client_for(owner, tenant).get(VARIANTS, {"search": "Qopqoq"}).data[0]["price_min"] == "9000.00"

    product = client_for(staff_with(tenant, *BASIC), tenant).get(f"{PRODUCTS}{goods.product_id}/")
    assert product.data["variants"][0]["price_min"] == "0.00"


def test_a_price_filter_follows_the_sale_price_not_wholesale2(tenant, goods):
    client = client_for(staff_with(tenant, *BASIC), tenant)
    assert [row["id"] for row in client.get(VARIANTS, {"min_price": "11000"}).data] == [goods.pk]
    assert client.get(VARIANTS, {"max_price": "9500"}).data == []


def test_writes_to_wholesale2_without_the_permission_are_ignored(tenant, goods):
    client = client_for(staff_with(tenant, *BASIC), tenant)
    edited = client.patch(f"{VARIANTS}{goods.pk}/", {"price_min": "0", "price_recommended": "12500"}, format="json")
    assert edited.status_code == 200, edited.data
    goods.refresh_from_db()
    assert goods.price_min == D("9000.00") and goods.price_recommended == D("12500.00")

    created = client.post(PRODUCTS, {
        "name": "Chexol", "category_id": goods.product.category_id, "variant_name": "Standart", "unit": "dona",
        "price_partner": "5000", "price_min": "4000", "price_recommended": "7000",
    }, format="json")
    assert created.status_code == 201, created.data
    assert ProductVariant.objects.get(product__name="Chexol").price_min == D("0")


def test_wholesale2_is_optional_on_a_new_product(tenant, owner, goods):
    created = client_for(owner, tenant).post(PRODUCTS, {
        "name": "Kabel", "category_id": goods.product.category_id, "variant_name": "Standart", "unit": "dona",
        "price_partner": "5000", "price_recommended": "7000",
    }, format="json")
    assert created.status_code == 201, created.data
    assert ProductVariant.objects.get(product__name="Kabel").price_min == D("0")


def test_price_table_and_history_leave_wholesale2_out_without_the_permission(tenant, owner, goods):
    owner_client = client_for(owner, tenant)
    changed = owner_client.post(REVALUE, {"lines": [{"variant_id": goods.pk, "price_min": "8500"}]}, format="json")
    assert changed.status_code == 200, changed.data
    assert PriceChange.objects.filter(product_variant=goods).count() == 1

    staff = client_for(staff_with(tenant, *BASIC), tenant)
    table = staff.get(PRICES)
    assert "price_min" not in table.data["results"][0]
    assert staff.get(HISTORY).data["results"] == [], "a change of Ulgurji 2 alone is not listed"
    assert owner_client.get(HISTORY).data["results"][0]["new_min"] == "8500.00"

    ignored = staff.post(REVALUE, {"lines": [{"variant_id": goods.pk, "price_min": "1", "price_recommended": "13000"}]},
                         format="json")
    assert ignored.status_code == 200, ignored.data
    goods.refresh_from_db()
    assert goods.price_min == D("8500.00") and goods.price_recommended == D("13000.00")
    row = staff.get(HISTORY).data["results"][0]
    assert "new_min" not in row and row["new_recommended"] == "13000.00"


class TestWholesale2Sale:
    def test_sells_at_wholesale2_and_falls_back_to_wholesale1(self, tenant, owner, goods):
        sale = SaleService.create_sale(
            tenant=tenant, user=owner, items_data=[{"product_variant_id": goods.pk, "quantity": "2"}], wholesale2=True,
        )[0]
        assert sale.is_partner_sale is True
        assert sale.items.get().unit_price == D("9000.00")

        goods.price_min = D("0")
        goods.save(update_fields=["price_min"])
        sale = SaleService.create_sale(
            tenant=tenant, user=owner, items_data=[{"product_variant_id": goods.pk, "quantity": "1"}], wholesale2=True,
        )[0]
        assert sale.items.get().unit_price == D("10000.00")

    def test_needs_the_permission(self, tenant, goods):
        cashier = staff_with(tenant, *BASIC)
        with pytest.raises(SaleServiceError, match="ruxsatingiz yo‘q"):
            SaleService.create_sale(
                tenant=tenant, user=cashier, items_data=[{"product_variant_id": goods.pk, "quantity": "1"}],
                wholesale2=True,
            )
        allowed = staff_with(tenant, *BASIC, "catalog.view_wholesale2")
        sale = SaleService.create_sale(
            tenant=tenant, user=allowed, items_data=[{"product_variant_id": goods.pk, "quantity": "1"}], wholesale2=True,
        )[0]
        assert sale.items.get().unit_price == D("9000.00")

    def test_retail_never_falls_back_to_wholesale2(self, tenant, owner, goods):
        goods.price_recommended = D("0")
        goods.save(update_fields=["price_recommended"])
        with pytest.raises(SaleServiceError, match="narxi 0 dan katta"):
            SaleService.create_sale(tenant=tenant, user=owner, items_data=[{"product_variant_id": goods.pk, "quantity": "1"}])


def test_currency_conversion_is_a_permission_and_hides_the_cost(tenant, goods):
    url = CONVERT.format(goods.product.category_id)
    query = {"currency": "USD", "rate": "12000"}
    assert client_for(staff_with(tenant, *BASIC), tenant).get(url, query).status_code == 403
    preview = client_for(staff_with(tenant, *BASIC, "catalog.convert_currency"), tenant).get(url, query)
    assert preview.status_code == 200, preview.data
    assert "stock_value" not in preview.data and preview.data["variants"] == 1
    with_cost = client_for(staff_with(tenant, *BASIC, "catalog.convert_currency", "catalog.view_cost_price"), tenant)
    assert with_cost.get(url, query).data["stock_value"] == "140000.00"


def test_an_old_import_file_names_wholesale2_only_to_those_who_may_see_it(tenant, owner):
    from django.core.files.uploadedfile import SimpleUploadedFile

    def old_file():
        body = "mahsulot,kategoriya,sotuv_narxi,minimal_narx\nOlma,Mevalar,12000,9000\n"
        return SimpleUploadedFile("eski.csv", body.encode("utf-8-sig"), content_type="text/csv")

    url = "/api/v1/catalog/import/preview/"
    seller = client_for(staff_with(tenant, *BASIC), tenant).post(url, {"file": old_file()})
    assert seller.status_code == 400 and "minimal_narx" in str(seller.data)
    assert "ulgurji_2" not in str(seller.data).lower() and "ulgurji 2" not in str(seller.data).lower()
    allowed = client_for(owner, tenant).post(url, {"file": old_file()})
    assert allowed.status_code == 400 and "ulgurji_2" in str(allowed.data)
