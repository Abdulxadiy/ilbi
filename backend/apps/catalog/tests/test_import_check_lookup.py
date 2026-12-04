"""The import check looks every row up in an index of the catalog; the verdicts must not change."""
import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from apps.catalog.services.import_service import CatalogImportService
from tests.factories import CategoryFactory, ProductFactory, ProductVariantFactory

pytestmark = pytest.mark.django_db


def row(number, **data):
    return {"row_number": number, "data": {"price_recommended": "1000", **data}}


def errors(checked):
    return {item["row_number"]: item["errors"] for item in checked}


def test_rows_are_matched_to_the_catalog_without_regard_to_letter_case(tenant, owner):
    drinks = CategoryFactory(tenant=tenant, name="Ichimliklar", currency="UZS")
    cola = ProductFactory(tenant=tenant, category=drinks, name="Coca-Cola")
    ProductVariantFactory(tenant=tenant, product=cola, name="0.5 L")
    archived = ProductFactory(tenant=tenant, category=drinks, name="Eski sharbat", is_active=False)
    ProductVariantFactory(tenant=tenant, product=archived, name="1 L")
    # The same names in a dollar category and in another shop are different goods.
    dollars = CategoryFactory(tenant=tenant, name="Ichimliklar", currency="USD")
    ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=dollars, name="Fanta"), name="1 L")
    foreign = ProductVariantFactory(name="1 L")
    foreign.product.name, foreign.product.category.name = "Fanta", "Ichimliklar"
    foreign.product.save()
    foreign.product.category.save()

    checked = errors(CatalogImportService.check_rows([
        row(2, name="COCA-COLA", category="ichimliklar", variant_name="0.5 l"),
        row(3, name="coca-cola", category="ICHIMLIKLAR", variant_name="1.5 L"),
        row(4, name="eski SHARBAT", category="Ichimliklar", variant_name="2 L"),
        row(5, name="Fanta", category="Ichimliklar", variant_name="1 L"),
        row(6, name="Fanta", category="Ichimliklar", variant_name="1 L", currency="USD"),
        row(7, name="Yangi mahsulot", category="Yangi kategoriya"),
    ], tenant, owner))

    already = "Bu mahsulot varianti allaqachon mavjud. Import mavjud tovarlarni o‘zgartirmaydi."
    assert checked[2] == {"name": already}
    assert checked[3] == {}, "a new variant of an existing product is accepted"
    assert checked[4] == {"name": already}, "an archived product is never extended"
    assert checked[5] == {}, "the soum category has no Fanta yet"
    assert checked[6] == {"name": already}
    assert checked[7] == {}


def test_ambiguous_names_in_the_catalog_are_reported(tenant, owner):
    first = CategoryFactory(tenant=tenant, name="Shirinliklar", currency="UZS")
    CategoryFactory(tenant=tenant, name="shirinliklar", currency="UZS")
    single = CategoryFactory(tenant=tenant, name="Non", currency="UZS")
    ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=single, name="Patir"))
    ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=single, name="PATIR"))
    CategoryFactory(tenant=tenant, name="Arxiv", currency="UZS", is_active=False)
    assert first.is_active

    checked = errors(CatalogImportService.check_rows([
        row(2, name="Tort", category="Shirinliklar"),
        row(3, name="patir", category="non", variant_name="Katta"),
        row(4, name="Kitob", category="arxiv"),
    ], tenant, owner))

    assert checked[2] == {"category": "Bir xil nomli kategoriyalar bor; avval ularning nomlarini farqlang."}
    assert checked[3] == {"name": "Bir xil nomli mahsulotlar bor; avval ularni farqlang."}
    assert checked[4] == {"category": "Kategoriya arxivlangan; avval faol kategoriya tanlang."}


def test_the_number_of_queries_does_not_grow_with_the_file_or_the_catalog(tenant, owner):
    category = CategoryFactory(tenant=tenant, name="Asosiy", currency="UZS")

    def measure(products, rows):
        for _ in range(products):
            ProductVariantFactory(tenant=tenant, product=ProductFactory(tenant=tenant, category=category))
        payload = [row(number + 2, name=f"Qator {number}", category="Asosiy") for number in range(rows)]
        with CaptureQueriesContext(connection) as captured:
            assert not any(item["errors"] for item in CatalogImportService.check_rows(payload, tenant, owner))
        return len(captured)

    assert measure(products=2, rows=2) == measure(products=20, rows=40)
