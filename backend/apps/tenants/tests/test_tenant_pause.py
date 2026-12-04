"""Switching a shop off and on: who may do it, what is remembered, what is logged."""

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Employee
from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.snapshots import LABELS
from apps.tenants import pause as tenant_pause
from apps.tenants.models import TenantPause
from tests.factories import EmployeeFactory, OwnerFactory, PlatformAdminFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db


def shop_with_owner(owner=None):
    owner = owner or OwnerFactory()
    tenant = TenantFactory(owner=owner)
    EmployeeFactory(user=owner, tenant=tenant, is_owner=True)
    return owner, tenant


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def pause_entries(tenant):
    return list(
        AuditLog.objects.filter(action=AuditAction.TENANT_UPDATE, target_model="Tenant", target_id=str(tenant.pk))
        .order_by("id")
    )


def test_owner_pauses_the_shop_they_work_in_and_it_is_recorded():
    owner, tenant = shop_with_owner()

    response = client_for(owner).post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))

    assert response.status_code == 200
    assert response.data == {"id": tenant.id, "is_active": False}
    tenant.refresh_from_db()
    assert tenant.is_active is False
    record = TenantPause.objects.get(tenant=tenant)
    assert record.paused_by_id == owner.id
    assert record.by_platform is False
    [entry] = pause_entries(tenant)
    assert entry.actor_id == owner.id
    assert entry.tenant_id == tenant.id
    assert entry.changes == {"is_active": {"old": True, "new": False}, "by": "owner"}


@pytest.mark.parametrize("header", [None, "paused", "other"])
def test_owner_switches_their_own_pause_off_again_whatever_shop_the_client_names(header):
    owner, tenant = shop_with_owner()
    _, other = shop_with_owner(owner)
    client = client_for(owner)
    assert client.post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id)).status_code == 200

    extra = {}
    if header:
        extra["HTTP_X_TENANT_ID"] = str(tenant.id if header == "paused" else other.id)
    response = client.post(f"/api/v1/tenants/{tenant.id}/activate/", **extra)

    assert response.status_code == 200
    assert response.data == {"id": tenant.id, "is_active": True}
    tenant.refresh_from_db()
    assert tenant.is_active is True
    assert not TenantPause.objects.filter(tenant=tenant).exists()
    paused, resumed = pause_entries(tenant)
    assert resumed.actor_id == owner.id
    assert resumed.changes == {"is_active": {"old": False, "new": True}, "by": "owner"}


def test_owner_with_one_shop_can_find_and_reopen_it_after_pausing():
    owner, tenant = shop_with_owner()
    client = client_for(owner)
    client.post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))
    assert client.get("/api/v1/tenants/my/").data == []

    listed = client.get("/api/v1/tenants/my/paused/")

    assert listed.status_code == 200
    [row] = listed.data
    assert row["id"] == tenant.id
    assert row["name"] == tenant.name
    assert row["can_resume"] is True
    assert row["paused_at"] is not None
    assert client.post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 200
    assert [item["id"] for item in client.get("/api/v1/tenants/my/").data] == [tenant.id]
    assert client.get("/api/v1/tenants/my/paused/").data == []


def test_platform_hold_cannot_be_lifted_by_the_owner():
    owner, tenant = shop_with_owner()
    admin = PlatformAdminFactory()
    assert client_for(admin).post(f"/api/v1/tenants/{tenant.id}/deactivate/").status_code == 200
    record = TenantPause.objects.get(tenant=tenant)
    assert (record.paused_by_id, record.by_platform) == (admin.id, True)
    assert pause_entries(tenant)[0].changes["by"] == "platform"

    refused = client_for(owner).post(f"/api/v1/tenants/{tenant.id}/activate/")

    assert refused.status_code == 403
    assert "platforma tomonidan" in str(refused.data)
    tenant.refresh_from_db()
    assert tenant.is_active is False
    [row] = client_for(owner).get("/api/v1/tenants/my/paused/").data
    assert row["can_resume"] is False

    assert client_for(admin).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 200
    tenant.refresh_from_db()
    assert tenant.is_active is True
    assert not TenantPause.objects.filter(tenant=tenant).exists()
    assert [entry.changes["is_active"]["new"] for entry in pause_entries(tenant)] == [False, True]


def test_platform_can_turn_an_owners_pause_into_its_own_hold():
    owner, tenant = shop_with_owner()
    admin = PlatformAdminFactory()
    client_for(owner).post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))

    assert client_for(admin).post(f"/api/v1/tenants/{tenant.id}/deactivate/").status_code == 200

    record = TenantPause.objects.get(tenant=tenant)
    assert (record.paused_by_id, record.by_platform) == (admin.id, True)
    assert client_for(owner).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    takeover = pause_entries(tenant)[-1]
    assert takeover.actor_id == admin.id
    assert takeover.changes["hold"] == {"old": "owner", "new": "platform"}


def test_a_shop_switched_off_before_pauses_were_recorded_needs_the_platform():
    owner, tenant = shop_with_owner()
    tenant.is_active = False
    tenant.save(update_fields=["is_active"])

    assert client_for(owner).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    [row] = client_for(owner).get("/api/v1/tenants/my/paused/").data
    assert (row["can_resume"], row["paused_at"]) == (False, None)

    assert client_for(PlatformAdminFactory()).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 200
    tenant.refresh_from_db()
    assert tenant.is_active is True


def test_nobody_else_can_reopen_a_paused_shop():
    owner, tenant = shop_with_owner()
    staff = StaffFactory()
    EmployeeFactory(user=staff, tenant=tenant, is_owner=False)
    other_owner, _ = shop_with_owner()
    client_for(owner).post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))

    for user in (staff, other_owner, StaffFactory()):
        assert client_for(user).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    assert APIClient().post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 401

    tenant.refresh_from_db()
    assert tenant.is_active is False
    assert len(pause_entries(tenant)) == 1


def test_a_former_owner_cannot_reopen_the_shop_they_paused():
    former, tenant = shop_with_owner()
    client_for(former).post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))
    successor = OwnerFactory()
    tenant.owner = successor
    tenant.save(update_fields=["owner"])
    Employee.objects.filter(tenant=tenant, user=former).update(is_active=False)
    EmployeeFactory(user=successor, tenant=tenant, is_owner=True)

    assert client_for(former).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    # The successor did not pause it either: the platform settles this one.
    assert client_for(successor).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    tenant.refresh_from_db()
    assert tenant.is_active is False


def test_an_owner_who_lost_the_owner_seat_cannot_reopen_the_shop():
    owner, tenant = shop_with_owner()
    client_for(owner).post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))
    Employee.objects.filter(tenant=tenant, user=owner).update(is_active=False)

    assert client_for(owner).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 403
    tenant.refresh_from_db()
    assert tenant.is_active is False


def test_owner_still_cannot_pause_a_shop_other_than_the_one_they_work_in():
    owner, working = shop_with_owner()
    _, second = shop_with_owner(owner)
    stranger_owner, foreign = shop_with_owner()
    client = client_for(owner)

    assert client.post(f"/api/v1/tenants/{second.id}/deactivate/", HTTP_X_TENANT_ID=str(working.id)).status_code == 403
    assert client.post(f"/api/v1/tenants/{foreign.id}/deactivate/", HTTP_X_TENANT_ID=str(working.id)).status_code == 403
    staff = StaffFactory()
    EmployeeFactory(user=staff, tenant=working, is_owner=False)
    assert client_for(staff).post(f"/api/v1/tenants/{working.id}/deactivate/").status_code == 403

    for tenant in (working, second, foreign):
        tenant.refresh_from_db()
        assert tenant.is_active is True
    assert not TenantPause.objects.exists()


def test_repeating_a_request_changes_and_logs_nothing():
    owner, tenant = shop_with_owner()
    admin = client_for(PlatformAdminFactory())

    assert admin.post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 200
    assert pause_entries(tenant) == []
    assert client_for(owner).post(f"/api/v1/tenants/{tenant.id}/activate/").status_code == 200
    assert pause_entries(tenant) == []

    assert admin.post(f"/api/v1/tenants/{tenant.id}/deactivate/").status_code == 200
    first = TenantPause.objects.get(tenant=tenant).paused_at
    assert admin.post(f"/api/v1/tenants/{tenant.id}/deactivate/").status_code == 200
    assert TenantPause.objects.get(tenant=tenant).paused_at == first
    assert len(pause_entries(tenant)) == 1


def test_unknown_shop_is_not_found():
    admin = client_for(PlatformAdminFactory())

    assert admin.post("/api/v1/tenants/999999/activate/").status_code == 404
    assert admin.post("/api/v1/tenants/999999/deactivate/").status_code == 404


def test_paused_list_shows_only_the_callers_own_switched_off_shops():
    owner, paused = shop_with_owner()
    _, working = shop_with_owner(owner)
    other_owner, foreign = shop_with_owner()
    client_for(owner).post(f"/api/v1/tenants/{paused.id}/deactivate/", HTTP_X_TENANT_ID=str(paused.id))
    client_for(other_owner).post(f"/api/v1/tenants/{foreign.id}/deactivate/", HTTP_X_TENANT_ID=str(foreign.id))

    response = client_for(owner).get("/api/v1/tenants/my/paused/", HTTP_X_TENANT_ID=str(working.id))

    assert response.status_code == 200
    assert [row["id"] for row in response.data] == [paused.id]
    assert set(response.data[0]) == {"id", "name", "public_code", "address", "paused_at", "can_resume"}


def test_paused_list_is_for_owners_only():
    owner, tenant = shop_with_owner()
    staff = StaffFactory()
    EmployeeFactory(user=staff, tenant=tenant, is_owner=False)

    assert client_for(staff).get("/api/v1/tenants/my/paused/").status_code == 403
    assert client_for(PlatformAdminFactory()).get("/api/v1/tenants/my/paused/").status_code == 403
    assert APIClient().get("/api/v1/tenants/my/paused/").status_code == 401


def test_a_paused_shop_stays_closed_for_work_until_it_is_reopened():
    owner, tenant = shop_with_owner()
    client = client_for(owner)
    client.post(f"/api/v1/tenants/{tenant.id}/deactivate/", HTTP_X_TENANT_ID=str(tenant.id))

    assert client.get("/api/v1/tenants/current/", HTTP_X_TENANT_ID=str(tenant.id)).status_code == 403

    client.post(f"/api/v1/tenants/{tenant.id}/activate/")
    assert client.get("/api/v1/tenants/current/", HTTP_X_TENANT_ID=str(tenant.id)).status_code == 200


def test_the_pause_record_is_not_part_of_the_desktop_sync_schema():
    # Tenant's own columns are compared by installed desktop apps; the record must stay outside.
    assert "tenants.tenantpause" not in LABELS
    assert "pause" not in {field.name for field in tenant_pause.Tenant._meta.fields}
