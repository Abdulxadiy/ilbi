"""A password change and its audit entry are saved together or not at all (audit CODE-02)."""

from unittest.mock import patch

import pytest
from api.v1.accounts.views.misc import issue_tokens
from apps.accounts.services.password_reset_service import change_password_with_old
from apps.core.models import AuditAction, AuditLog
from django.db import DataError, connection
from rest_framework.test import APIClient
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

OLD_PASSWORD = "BeforeChangeSynthetic785!"
NEW_PASSWORD = "AfterChangeSynthetic936!"
CHANGE_URL = "/api/v1/auth/change-password/"


@pytest.fixture
def staff():
    user = StaffFactory(username="audit_change_user", password=OLD_PASSWORD)
    tenant = TenantFactory()
    EmployeeFactory(user=user, tenant=tenant, is_active=True)
    return user, tenant


def broken_audit(**kwargs):
    # A genuine database error inside the transaction, as a failed insert would raise.
    with connection.cursor() as cursor:
        cursor.execute("SELECT 1 / 0")


def change_in_profile(user, raise_errors=True):
    client = APIClient(raise_request_exception=raise_errors)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user)['access']}")
    return client.post(CHANGE_URL, {"old_password": OLD_PASSWORD, "new_password": NEW_PASSWORD}, format="json")


@pytest.mark.django_db
def test_profile_change_records_who_changed_it_and_in_which_shop(staff):
    user, tenant = staff
    response = change_in_profile(user)
    assert response.status_code == 200
    user.refresh_from_db()
    entry = AuditLog.objects.get(action=AuditAction.PASSWORD_RESET, target_id=str(user.id))
    assert entry.actor_id == user.id
    assert entry.tenant_id == tenant.id
    assert entry.changes == {"token_version": user.token_version}


@pytest.mark.django_db
def test_change_with_old_password_records_who_changed_it_and_in_which_shop(staff):
    user, tenant = staff
    ok, _message, changed = change_password_with_old(user.username, OLD_PASSWORD, NEW_PASSWORD)
    assert ok and changed.pk == user.pk
    entry = AuditLog.objects.get(action=AuditAction.PASSWORD_RESET, target_id=str(user.id))
    assert entry.actor_id == user.id
    assert entry.tenant_id == tenant.id


# Real transactions, so the outcome is what production sees: before this fix the
# failed entry was swallowed, the transaction was already broken, and the change
# vanished at commit while the page still said it was saved.
@pytest.mark.django_db(transaction=True)
def test_profile_change_is_not_saved_without_its_audit_entry(staff):
    user, _tenant = staff
    version = user.token_version
    with patch("apps.core.services.audit_service.AuditService.log", side_effect=broken_audit):
        response = change_in_profile(user, raise_errors=False)
    assert response.status_code == 500
    user.refresh_from_db()
    assert user.check_password(OLD_PASSWORD)
    assert user.token_version == version
    assert not AuditLog.objects.filter(action=AuditAction.PASSWORD_RESET, target_id=str(user.id)).exists()


@pytest.mark.django_db(transaction=True)
def test_change_with_old_password_is_not_saved_without_its_audit_entry(staff):
    user, _tenant = staff
    version = user.token_version
    with patch("apps.core.services.audit_service.AuditService.log", side_effect=broken_audit):
        with pytest.raises(DataError):
            change_password_with_old(user.username, OLD_PASSWORD, NEW_PASSWORD)
    user.refresh_from_db()
    assert user.check_password(OLD_PASSWORD)
    assert user.token_version == version
