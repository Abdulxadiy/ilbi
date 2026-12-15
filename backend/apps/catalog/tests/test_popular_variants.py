"""The phone till lists the goods a shop sells most often first (?ordering=popular)."""

import pytest
from rest_framework.test import APIClient

from tests.factories import ProductVariantFactory, SaleFactory, SaleItemFactory, TenantFactory

pytestmark = pytest.mark.django_db
URL = "/api/v1/catalog/variants/"


def test_popular_goods_come_first_and_other_shops_do_not_count(tenant, owner):
    quiet, often, once = (
        ProductVariantFactory(tenant=tenant, product__tenant=tenant, product__category__tenant=tenant, name=name)
        for name in ("Quiet", "Often", "Once")
    )
    for _ in range(3):
        SaleItemFactory(sale=SaleFactory(tenant=tenant, sold_by=owner), product_variant=often)
    SaleItemFactory(sale=SaleFactory(tenant=tenant, sold_by=owner), product_variant=once)
    other = TenantFactory()
    for _ in range(5):
        SaleItemFactory(sale=SaleFactory(tenant=other), product_variant=quiet)

    client = APIClient()
    client.force_authenticate(owner)
    response = client.get(URL, {"ordering": "popular", "page": 1, "page_size": 10})

    assert response.status_code == 200
    ids = [row["id"] for row in response.data["results"]]
    assert ids[:3] == [often.pk, once.pk, quiet.pk]
    plain = client.get(URL, {"page": 1, "page_size": 10}).data["results"]
    assert [row["id"] for row in plain][:3] == sorted([quiet.pk, often.pk, once.pk])
