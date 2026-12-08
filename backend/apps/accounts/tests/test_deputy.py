"""O‘rinbosar (deputy): every right of the owner in one shop, always in the owner's name."""

from datetime import timedelta

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import DeputyTerm, Employee
from apps.accounts.services import deputy_service
from apps.accounts.services.permission_service import PermissionService
from apps.core.models import AuditAction, AuditLog
from apps.permissions.models import Permission
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

OWNER_PASSWORD = "Owner-secret-123"


def client_for(user, tenant=None):
    client = APIClient()
    client.force_authenticate(user=user)
    if tenant:
        client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


@pytest.fixture
def shop(tenant, owner):
    owner.first_name, owner.last_name = "Abdulxadiy", "Obidov"
    owner.set_password(OWNER_PASSWORD)
    owner.save()
    return tenant


@pytest.fixture
def worker(shop):
    return EmployeeFactory(
        tenant=shop, user=StaffFactory(first_name="Ali", last_name="Valiyev", password="Worker-secret-123"),
    )


@pytest.fixture
def cashier(shop):
    return EmployeeFactory(tenant=shop, user=StaffFactory(first_name="Vali", password="Cashier-secret-123"))


def deputy_url(employee):
    return f"/api/v1/tenants/{employee.tenant_id}/employees/{employee.pk}/deputy/"


def appoint(owner, employee, password=OWNER_PASSWORD):
    return client_for(owner, employee.tenant).post(deputy_url(employee), {"password": password}, format="json")


def test_owner_appoints_with_password_and_it_is_audited(owner, worker):
    assert appoint(owner, worker, "wrong").status_code == 400
    assert not DeputyTerm.objects.exists()

    response = appoint(owner, worker)
    assert response.status_code == 200, response.data
    assert response.data["role"] == "deputy"
    assert response.data["deputy"]["owner_name"] == "Abdulxadiy Obidov"
    term = DeputyTerm.objects.get()
    assert term.owner == owner and term.ended_at is None
    log = AuditLog.objects.get(action=AuditAction.DEPUTY_APPOINT)
    assert log.actor == owner and log.tenant_id == worker.tenant_id
    assert appoint(owner, worker).status_code == 400  # already a deputy


def test_only_the_owner_appoints(owner, worker, cashier, platform_admin):
    assert appoint(owner, worker).status_code == 200
    # A deputy cannot appoint another deputy, nor can a plain employee or the platform.
    assert client_for(worker.user, worker.tenant).post(
        deputy_url(cashier), {"password": "Worker-secret-123"}, format="json",
    ).status_code == 403
    assert client_for(cashier.user, cashier.tenant).post(
        deputy_url(cashier), {"password": "Cashier-secret-123"}, format="json",
    ).status_code == 403
    assert client_for(platform_admin).post(deputy_url(cashier), {"password": "x"}, format="json").status_code == 403
    assert DeputyTerm.objects.count() == 1


def test_deputy_holds_every_permission_including_owner_only(owner, worker):
    tenant = worker.tenant
    assert not PermissionService.has_permission(worker.user, "sales.void_sale", tenant=tenant)
    appoint(owner, worker)
    worker.refresh_from_db()
    for code in ["sales.void_sale", "catalog.view_cost_price", "employees.hire_employee", "sales.correct_debt_payment"]:
        assert PermissionService.has_permission(worker.user, code, tenant=tenant), code
    other = TenantFactory()
    assert not PermissionService.has_permission(worker.user, "sales.void_sale", tenant=other)


def test_profile_tells_clients_about_the_deputy(owner, worker):
    appoint(owner, worker)
    data = client_for(worker.user, worker.tenant).get("/api/v1/auth/profile/").data
    row = data["tenants"][0]
    assert row["is_deputy"] is True and row["is_owner"] is False
    assert row["deputy_owner_name"] == "Abdulxadiy Obidov"
    assert "*" in row["permissions"]
    assert "sales.void_sale" in row["permissions"]
    assert Permission.objects.count() + 1 == len(row["permissions"])


def test_deputy_uses_owner_only_pages(owner, worker):
    appoint(owner, worker)
    client = client_for(worker.user, worker.tenant)
    assert client.get("/api/v1/audit/logs/").status_code == 200
    assert client.get(f"/api/v1/tenants/{worker.tenant_id}/employees/").status_code == 200
    assert client.get("/api/v1/sales/bonus/report/").data["can_export"] is True


def test_plain_staff_still_cannot_see_owner_pages(worker):
    client = client_for(worker.user, worker.tenant)
    assert client.get("/api/v1/audit/logs/").status_code == 403
    assert client.get(f"/api/v1/tenants/{worker.tenant_id}/employees/").status_code == 403


def test_deputy_manages_staff_but_not_the_owner_or_other_deputies(owner, shop, worker, cashier):
    appoint(owner, worker)
    third = EmployeeFactory(tenant=shop, user=StaffFactory(password="Third-secret-123"))
    appoint(owner, third)
    client = client_for(worker.user, shop)
    owner_row = Employee.objects.get(user=owner, tenant=shop)

    listing = {row["id"]: row for row in client.get(f"/api/v1/tenants/{shop.pk}/employees/").data["results"]}
    assert listing[cashier.pk]["actions"]["block"] is True
    assert listing[third.pk]["actions"]["block"] is False
    assert listing[owner_row.pk]["actions"]["block"] is False
    assert listing[cashier.pk]["actions"]["appoint_deputy"] is False

    assert client.post(
        f"/api/v1/tenants/{shop.pk}/employees/{cashier.pk}/account-status/",
        {"blocked": True, "reason": "Tekshiruv uchun"}, format="json",
    ).status_code == 200
    assert client.post(
        f"/api/v1/tenants/{shop.pk}/employees/{third.pk}/account-status/",
        {"blocked": True, "reason": "Tekshiruv uchun"}, format="json",
    ).status_code == 403
    assert client.post(
        f"/api/v1/tenants/{shop.pk}/employees/fire/", {"target_user_id": third.user_id}, format="json",
    ).status_code == 400
    assert client.delete(deputy_url(third), {"reason": "x"}, format="json").status_code == 403


def test_deputy_hires_into_the_shop(owner, worker):
    appoint(owner, worker)
    response = client_for(worker.user, worker.tenant).post(
        f"/api/v1/tenants/{worker.tenant_id}/employees/hire/", {"phone_number": "+998901112233"}, format="json",
    )
    assert response.status_code == 201, response.data
    hire = AuditLog.objects.get(action=AuditAction.EMPLOYEE_HIRE, actor=worker.user)
    assert hire.changes["nomidan"]["owner"] == "Abdulxadiy Obidov"
    assert hire.changes["nomidan"]["deputy"] == "Ali Valiyev"


def test_audit_rows_name_the_owner(owner, worker):
    appoint(owner, worker)
    client = client_for(worker.user, worker.tenant)
    client.post(
        f"/api/v1/tenants/{worker.tenant_id}/employees/hire/", {"phone_number": "+998901112244"}, format="json",
    )
    rows = client_for(owner, worker.tenant).get("/api/v1/audit/logs/", {"action": "employee_hire"}).data["results"]
    assert rows[0]["actor_name"] == "Abdulxadiy Obidov nomidan Ali Valiyev"


def test_revoke_and_firing_end_the_term(owner, worker, cashier, platform_admin):
    appoint(owner, worker)
    response = client_for(owner, worker.tenant).delete(deputy_url(worker), {"reason": "Ta’til"}, format="json")
    assert response.status_code == 200 and response.data["role"] == "staff"
    assert not PermissionService.has_permission(worker.user, "sales.void_sale", tenant=worker.tenant)
    assert AuditLog.objects.filter(action=AuditAction.DEPUTY_REVOKE).count() == 1

    appoint(owner, cashier)
    response = client_for(owner, cashier.tenant).post(
        f"/api/v1/tenants/{cashier.tenant_id}/employees/fire/", {"target_user_id": cashier.user_id}, format="json",
    )
    assert response.status_code == 200
    assert not DeputyTerm.objects.filter(ended_at__isnull=True).exists()


def test_platform_admin_may_end_an_appointment(owner, worker, platform_admin):
    appoint(owner, worker)
    response = client_for(platform_admin).delete(deputy_url(worker), {"reason": "Xavfsizlik"}, format="json")
    assert response.status_code == 200
    assert DeputyTerm.objects.get().ended_by == platform_admin


def test_change_of_owner_ends_terms(owner, shop, worker, platform_admin):
    appoint(owner, worker)
    from apps.tenants.services import TenantService

    new_owner = StaffFactory(role="owner", phone_number="+998907778899")
    TenantService.change_owner(tenant=shop, new_owner=new_owner, changed_by=platform_admin)
    assert not deputy_service.is_deputy(worker.user, shop)


def test_labels_follow_the_term_dates(owner, worker):
    term = appoint(owner, worker) and DeputyTerm.objects.get()
    before = term.started_at - timedelta(minutes=5)
    assert deputy_service.acting_name(worker.user, worker.tenant_id, before) == "Ali Valiyev"
    assert deputy_service.acting_name(worker.user, worker.tenant_id) == "Abdulxadiy Obidov nomidan Ali Valiyev"
    term.started_at = timezone.now() - timedelta(hours=1)
    term.ended_at = timezone.now()
    term.save()
    # A record made while the term ran keeps saying so; a new one does not.
    assert deputy_service.acting_name(worker.user, worker.tenant_id, term.ended_at - timedelta(minutes=30)).startswith(
        "Abdulxadiy Obidov nomidan"
    )
    assert deputy_service.acting_name(worker.user, worker.tenant_id, term.ended_at + timedelta(seconds=1)) == "Ali Valiyev"


def test_receipt_carries_owner_name(owner, worker):
    from apps.sales.document_identity import document_snapshot

    appoint(owner, worker)
    snapshot = document_snapshot(worker.tenant, worker.user, None)
    assert snapshot["document_parties"]["cashier_name"] == "Abdulxadiy Obidov nomidan Ali Valiyev"


def test_desktop_grant_gives_a_deputy_every_permission(owner, worker):
    from apps.desktop_sync.grants import access_policy

    plain = access_policy(worker.user, worker.tenant_id)
    assert "deputy" not in plain
    appoint(owner, worker)
    policy = access_policy(worker.user, worker.tenant_id)
    assert policy["deputy"]["owner"] == "Abdulxadiy Obidov"
    assert len(policy["permissions"]) == Permission.objects.count()
    assert policy["owner"] is False


def test_deputy_reads_the_owner_guides(owner, worker):
    plain = client_for(worker.user).get("/api/v1/docs/", {"doc": "owner_qollanma"})
    assert plain.status_code == 403
    assert appoint(owner, worker).status_code == 200
    listed = client_for(worker.user).get("/api/v1/docs/")
    assert "owner_qollanma" in {row["key"] for row in listed.data["documents"]}
    assert client_for(worker.user).get("/api/v1/docs/", {"doc": "owner_qollanma"}).status_code in (200, 404)
