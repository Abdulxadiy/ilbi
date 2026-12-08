"""Platform administrator: rename a sign-in name, delete an account for good."""

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import AuthSession, Employee, User
from apps.accounts.services import account_admin
from apps.core.models import AuditAction, AuditLog
from apps.sales.models import Sale
from apps.tg_bot.models import TelegramContact
from tests.factories import EmployeeFactory, OwnerFactory, PlatformAdminFactory, SaleFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

ADMIN_PASSWORD = "Admin-secret-2026"


@pytest.fixture
def admin():
    return PlatformAdminFactory(password=ADMIN_PASSWORD, first_name="Bosh", last_name="Admin")


def as_admin(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def rename(client, user, username, **extra):
    body = {"username": username, "expected_username": user.username or "", "admin_password": ADMIN_PASSWORD,
            "reason": "Egasi so‘radi", **extra}
    return client.post(f"/api/v1/platform/accounts/{user.pk}/username/", body, format="json")


def delete(client, user, **extra):
    body = {"confirm_login": user.phone_number, "admin_password": ADMIN_PASSWORD, "reason": "Egasi yozma so‘radi", **extra}
    return client.post(f"/api/v1/platform/accounts/{user.pk}/delete/", body, format="json")


def test_admin_renames_and_the_person_signs_in_again(admin):
    person = StaffFactory(username="vali")
    version = person.token_version
    client = as_admin(admin)
    assert rename(client, person, "vali.kassir", admin_password="wrong").status_code == 400
    answer = rename(client, person, "vali.kassir")
    assert answer.status_code == 200, answer.data
    person.refresh_from_db()
    assert person.username == "vali.kassir"
    assert person.token_version == version + 1
    assert not AuthSession.objects.filter(user=person, ended_at__isnull=True).exists()
    row = AuditLog.objects.get(action=AuditAction.ACCOUNT_IDENTITY_UPDATE, target_id=str(person.pk))
    assert row.changes["old_username"] == "vali" and row.changes["new_username"] == "vali.kassir"


def test_rename_checks_the_name(admin):
    StaffFactory(username="Band")
    person = StaffFactory(username="vali")
    client = as_admin(admin)
    assert rename(client, person, "band").status_code == 400  # taken, letter case ignored
    assert rename(client, person, "+998901234567").status_code == 400  # looks like a phone
    assert rename(client, person, "ab").status_code == 400
    assert rename(client, person, "vali").status_code == 400  # same name
    assert rename(client, person, "yangi", expected_username="eski").status_code == 400  # stale page
    other_admin = PlatformAdminFactory()
    assert rename(client, other_admin, "boshqa.admin").status_code == 400
    assert rename(as_admin(StaffFactory()), person, "yangi.nom").status_code == 403


def test_owner_cannot_be_deleted_before_the_shop(admin):
    shop = TenantFactory()
    client = as_admin(admin)
    preview = client.get(f"/api/v1/platform/accounts/{shop.owner_id}/delete/")
    assert preview.status_code == 200
    assert preview.data["can_delete"] is False and preview.data["owned_shops"][0]["id"] == shop.pk
    assert delete(client, shop.owner).status_code == 400
    assert User.objects.filter(pk=shop.owner_id).exists()


def test_account_without_shop_records_is_removed_completely(admin):
    person = StaffFactory(username="toza", phone_number="+998901110000")
    shop = TenantFactory()
    EmployeeFactory(tenant=shop, user=person)
    TelegramContact.objects.create(phone_number=person.phone_number, chat_id="555", bot_id="1")
    client = as_admin(admin)
    preview = client.get(f"/api/v1/platform/accounts/{person.pk}/delete/")
    assert preview.data["mode"] == "full" and preview.data["can_delete"] is True
    assert delete(client, person, confirm_login="+998900000000").status_code == 400
    assert delete(client, person, admin_password="wrong").status_code == 400
    answer = delete(client, person)
    assert answer.status_code == 200, answer.data
    assert answer.data["mode"] == "full"
    assert not User.objects.filter(pk=person.pk).exists()
    assert not Employee.objects.filter(user_id=person.pk).exists()
    assert not TelegramContact.objects.filter(phone_number="+998901110000").exists()
    row = AuditLog.objects.get(action=AuditAction.USER_DELETE)
    assert row.changes["mode"] == "full" and row.changes["archive"]["bytes"] > 0
    listed = client.get("/api/v1/platform/accounts/deleted/").data["results"]
    assert listed[0]["phone_number"] == "+998901110000"
    # The phone number is free for a new account.
    assert StaffFactory(phone_number="+998901110000").pk


def test_account_with_sales_leaves_a_locked_stub(admin):
    person = StaffFactory(username="sotuvchi", first_name="Ali", last_name="Valiyev", email="ali@example.com")
    shop = TenantFactory()
    EmployeeFactory(tenant=shop, user=person)
    sale = SaleFactory(tenant=shop, sold_by=person)
    client = as_admin(admin)
    assert client.get(f"/api/v1/platform/accounts/{person.pk}/delete/").data["mode"] == "stub"
    answer = delete(client, person)
    assert answer.status_code == 200, answer.data
    stub = User.objects.get(pk=person.pk)
    assert stub.phone_number == account_admin.deleted_login(person.pk)
    assert stub.username is None and stub.email is None and not stub.is_active and not stub.has_usable_password()
    assert stub.get_full_name() == "Ali Valiyev"
    assert Sale.objects.get(pk=sale.pk).sold_by_id == person.pk
    assert not Employee.objects.filter(user=stub, is_active=True).exists()
    # The stub is gone from the accounts list and cannot be deleted or renamed again.
    rows = client.get("/api/v1/platform/accounts/").data["results"]
    assert person.pk not in {row["id"] for row in rows}
    assert delete(client, stub, confirm_login=stub.phone_number).status_code == 404
    assert rename(client, stub, "qayta").status_code == 404


def test_admins_and_self_are_protected(admin):
    client = as_admin(admin)
    assert delete(client, admin, confirm_login=admin.phone_number).status_code == 400
    other = PlatformAdminFactory()
    assert delete(client, other, confirm_login=other.phone_number).status_code == 400
    owner = OwnerFactory()
    assert delete(as_admin(owner), StaffFactory()).status_code == 403
