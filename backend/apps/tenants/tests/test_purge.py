"""Deleting a shop for good: only the platform, only a paused shop, archive first, other shops untouched."""

import gzip
import hashlib
import json

import pytest
from django.core.files.storage import default_storage
from rest_framework.test import APIClient

from apps.accounts.models import DeputyTerm, Employee, User
from apps.catalog.models import Product, ProductVariant
from apps.core.models import AuditAction, AuditLog
from apps.core.services.audit_service import AuditService
from apps.sales.models import Sale, SaleItem
from apps.tenants.models import Tenant
from tests.factories import (
    CounterpartyFactory,
    EmployeeFactory,
    ProductVariantFactory,
    SaleFactory,
    SaleItemFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

ADMIN_PASSWORD = "Admin-secret-123"


@pytest.fixture(autouse=True)
def media(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path


@pytest.fixture
def admin(platform_admin):
    platform_admin.set_password(ADMIN_PASSWORD)
    platform_admin.save()
    return platform_admin


@pytest.fixture
def doomed(tenant, owner):
    worker = EmployeeFactory(tenant=tenant, user=StaffFactory(password="Worker-secret-123"))
    DeputyTerm.objects.create(tenant=tenant, employee=worker, user=worker.user, owner=owner, owner_name="Ega")
    variant = ProductVariantFactory(product__category__tenant=tenant)
    sale = SaleFactory(tenant=tenant, sold_by=worker.user, counterparty=CounterpartyFactory(tenant=tenant))
    SaleItemFactory(sale=sale, product_variant=variant)
    AuditService.log(action=AuditAction.TENANT_UPDATE, actor=owner, tenant=tenant, description="test")
    return {"tenant": tenant, "worker": worker, "variant": variant, "sale": sale}


@pytest.fixture
def neighbour():
    other = TenantFactory()
    variant = ProductVariantFactory(product__category__tenant=other)
    sale = SaleFactory(tenant=other)
    SaleItemFactory(sale=sale, product_variant=variant)
    return {"tenant": other, "variant": variant, "sale": sale}


def admin_client(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def pause(tenant):
    tenant.is_active = False
    tenant.save(update_fields=["is_active"])


def purge(client, tenant, **extra):
    body = {"admin_password": ADMIN_PASSWORD, "confirm_name": tenant.name, "reason": "Sinov do‘koni, kerak emas"}
    body.update(extra)
    return client.post(f"/api/v1/tenants/{tenant.pk}/purge/", body, format="json")


def test_only_the_platform_admin_may_delete(doomed, owner):
    tenant = doomed["tenant"]
    pause(tenant)
    client = APIClient()
    client.force_authenticate(user=owner)
    assert client.get(f"/api/v1/tenants/{tenant.pk}/purge/").status_code == 403
    assert client.post(f"/api/v1/tenants/{tenant.pk}/purge/", {}, format="json").status_code == 403
    assert Tenant.objects.filter(pk=tenant.pk).exists()


def test_preview_and_guards(doomed, admin):
    tenant = doomed["tenant"]
    client = admin_client(admin)
    preview = client.get(f"/api/v1/tenants/{tenant.pk}/purge/").data
    assert preview["can_delete"] is False  # still open
    assert preview["counts"]["sotuvlar"] == 1 and preview["people"] == 2

    response = purge(client, tenant)
    assert response.status_code == 400 and "to‘xtating" in response.data["detail"]
    pause(tenant)
    assert purge(client, tenant, admin_password="wrong").status_code == 400
    assert purge(client, tenant, confirm_name=tenant.name + "x").status_code == 400
    assert purge(client, tenant, reason="yo").status_code == 400
    assert Tenant.objects.filter(pk=tenant.pk).exists()
    assert client.get(f"/api/v1/tenants/{tenant.pk}/purge/").data["can_delete"] is True


def test_delete_removes_everything_of_the_shop_and_nothing_else(doomed, neighbour, admin, owner):
    tenant, worker = doomed["tenant"], doomed["worker"]
    pause(tenant)
    versions = {user.pk: user.token_version for user in User.objects.filter(pk__in=[owner.pk, worker.user_id])}

    response = purge(admin_client(admin), tenant)
    assert response.status_code == 200, response.data

    assert not Tenant.objects.filter(pk=tenant.pk).exists()
    assert not Sale.objects.filter(tenant_id=tenant.pk).exists()
    assert not SaleItem.objects.filter(sale_id=doomed["sale"].pk).exists()
    assert not ProductVariant.objects.filter(pk=doomed["variant"].pk).exists()
    assert not Employee.objects.filter(tenant_id=tenant.pk).exists()
    assert not DeputyTerm.objects.exists()
    assert not AuditLog.objects.filter(tenant_id=tenant.pk).exists()

    # The other shop is untouched.
    assert Sale.objects.filter(pk=neighbour["sale"].pk).exists()
    assert Product.objects.filter(tenant=neighbour["tenant"]).exists()

    # Accounts stay, signed out; with no shop left they cannot sign in.
    for user in User.objects.filter(pk__in=versions):
        assert user.token_version == versions[user.pk] + 1
        assert not user.has_usable_password()

    log = AuditLog.objects.get(action=AuditAction.TENANT_DELETE)
    assert log.tenant_id is None and log.actor == admin
    assert log.changes["name"] == tenant.name and log.changes["reason"] == "Sinov do‘koni, kerak emas"
    archive = log.changes["archive"]
    with default_storage.open(archive["path"], "rb") as handle:
        content = handle.read()
    assert hashlib.sha256(content).hexdigest() == archive["sha256"]
    data = json.loads(gzip.decompress(content))
    assert data["meta"]["tenant"]["name"] == tenant.name
    models = {row["model"] for row in data["objects"]}
    assert {"tenants.tenant", "sales.sale", "sales.saleitem", "catalog.productvariant", "accounts.employee"} <= models

    listing = admin_client(admin).get("/api/v1/tenants/deleted/").data["results"]
    assert listing[0]["name"] == tenant.name and listing[0]["rows"] == log.changes["rows"]


def test_other_shops_records_block_the_deletion(doomed, neighbour, admin):
    tenant = doomed["tenant"]
    SaleFactory(tenant=neighbour["tenant"], b2b_target_tenant=tenant)
    pause(tenant)
    client = admin_client(admin)
    assert client.get(f"/api/v1/tenants/{tenant.pk}/purge/").data["can_delete"] is False
    response = purge(client, tenant)
    assert response.status_code == 400
    assert response.data["blocked_by"]
    assert Tenant.objects.filter(pk=tenant.pk).exists()
    assert Sale.objects.filter(tenant=tenant).exists()


def test_the_old_delete_route_still_refuses(doomed, admin):
    response = admin_client(admin).delete(f"/api/v1/tenants/{doomed['tenant'].pk}/")
    assert response.status_code == 405
