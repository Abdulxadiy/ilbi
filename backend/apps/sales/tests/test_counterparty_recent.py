"""The till's customer picker lists whoever bought here last first (?ordering=recent)."""

import pytest
from rest_framework.test import APIClient

from tests.factories import CounterpartyFactory, SaleFactory, TenantFactory

pytestmark = pytest.mark.django_db
URL = "/api/v1/sales/counterparties/"


def test_recent_buyers_come_first_then_names(tenant, owner):
    anvar = CounterpartyFactory(tenant=tenant, name="Anvar")
    bobur = CounterpartyFactory(tenant=tenant, name="Bobur")
    dilshod = CounterpartyFactory(tenant=tenant, name="Dilshod")
    SaleFactory(tenant=tenant, sold_by=owner, counterparty=bobur)
    SaleFactory(tenant=tenant, sold_by=owner, counterparty=dilshod)
    # A sale in another shop does not count here.
    SaleFactory(tenant=TenantFactory(), counterparty=anvar)

    client = APIClient()
    client.force_authenticate(owner)
    recent = client.get(URL, {"ordering": "recent", "page": 1}).data["results"]
    assert [row["name"] for row in recent][:3] == ["Dilshod", "Bobur", "Anvar"]
    plain = client.get(URL, {"page": 1}).data["results"]
    assert [row["name"] for row in plain][:3] == ["Anvar", "Bobur", "Dilshod"]
    found = client.get(URL, {"ordering": "recent", "search": "o", "page": 1}).data["results"]
    assert [row["name"] for row in found] == ["Dilshod", "Bobur"]
