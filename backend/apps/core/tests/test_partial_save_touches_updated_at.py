"""A partial save of a shop record moves its updated_at, as a full save always did."""
from datetime import timedelta

import pytest
from django.db import models
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.services.product_service import ProductService
from apps.core.models import AuditAction, AuditLog, BaseModel
from tests.factories import ProductVariantFactory

pytestmark = pytest.mark.django_db

LONG_AGO = timedelta(days=30)


def age(*rows):
    """Pretend the rows were last written a month ago."""
    stamp = timezone.now() - LONG_AGO
    for row in rows:
        type(row).objects.filter(pk=row.pk).update(updated_at=stamp)
        row.refresh_from_db()
    return stamp


def test_partial_save_writes_updated_at_and_an_empty_one_writes_nothing(tenant):
    variant = ProductVariantFactory(tenant=tenant)
    stamp = age(variant)

    variant.name = "Yangi nom"
    variant.save(update_fields=["name"])
    variant.refresh_from_db()
    assert variant.name == "Yangi nom"
    assert variant.updated_at > stamp

    stamp = age(variant)
    variant.name = "Saqlanmaydi"
    variant.save(update_fields=[])
    variant.refresh_from_db()
    assert variant.name == "Yangi nom" and variant.updated_at == stamp


def test_every_shop_model_reaches_the_rule_through_its_own_save(monkeypatch):
    def subclasses(model):
        for child in model.__subclasses__():
            yield child
            yield from subclasses(child)

    written = {}
    monkeypatch.setattr(
        models.Model, "save", lambda self, *args, **kwargs: written.update({type(self): kwargs.get("update_fields")})
    )
    concrete = [model for model in subclasses(BaseModel) if not model._meta.abstract]
    assert len(concrete) > 20
    for model in concrete:
        # Sale, Notification and DebtPayment replace save(); they must still pass through BaseModel.save.
        model().save(update_fields=["tenant"])
        assert set(written[model]) == {"tenant", "updated_at"}, model.__name__


def test_archiving_one_variant_moves_its_time_and_is_recorded_in_the_history(tenant, owner):
    keep = ProductVariantFactory(tenant=tenant)
    variant = ProductVariantFactory(tenant=tenant, product=keep.product, name="Qizil")
    stamp = age(variant)
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))

    response = client.post(f"/api/v1/catalog/variants/{variant.pk}/archive/")

    assert response.status_code == 200, response.data
    variant.refresh_from_db()
    assert variant.is_active is False and variant.updated_at > stamp
    # The audit note of this finding said no history entry is written; one always was.
    entry = AuditLog.objects.get(tenant=tenant, target_model="ProductVariant", target_id=str(variant.pk))
    assert entry.action == AuditAction.CATALOG_ARCHIVE and entry.actor == owner

    stamp = age(variant)
    ProductService.unarchive_variant(variant)
    variant.refresh_from_db()
    assert variant.is_active is True and variant.updated_at > stamp
