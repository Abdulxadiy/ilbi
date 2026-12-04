"""A run without REDIS_URL (local development) answers cleanly instead of failing on a missing client.

Production refuses to start without Redis, and the desktop app sends account
actions to the server, so this is the path of a developer machine only.
"""
import pytest
from django.core import mail
from rest_framework.test import APIClient

from apps.accounts.services import password_reset_service as service
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

REQUEST_URL = "/api/v1/auth/password-reset/request/"
CONFIRM_URL = "/api/v1/auth/password-reset/confirm/"
VERIFY_URL = "/api/v1/auth/password-reset/verify/"


@pytest.fixture(autouse=True)
def no_redis(monkeypatch):
    monkeypatch.setattr(service, "redis_client", None)


@pytest.fixture
def member(tenant):
    user = StaffFactory(email="member@example.com")
    return EmployeeFactory(user=user, tenant=tenant, is_active=True)


def test_service_functions_treat_every_link_as_absent(member):
    user = member.user
    assert service.is_in_cooldown(user.pk) is False
    assert service.peek_reset_token("any-token") is None
    assert service.consume_reset_token("any-token") is None
    assert service.resume_invitation("any-token") is None
    assert service.invitation_ttl("any-token") == 0
    assert service.confirm_password_reset("any-token", "AnotherStrongPass9") == (False, "invalid_or_expired_token", None)
    # Nothing can be stored, so there is nothing to revoke: both must simply return.
    service.invalidate_password_links(user.pk)
    service.complete_pending_invitations(user.pk)


def test_no_link_is_mailed_when_it_could_not_be_stored(member):
    assert service.request_password_reset_for_user(member.user_id) == (False, "service_unavailable")
    assert service.request_password_reset(identifier=member.user.username) == (False, "service_unavailable")
    assert mail.outbox == []


def test_public_form_says_the_service_is_down_for_known_and_unknown_logins_alike(member):
    known = APIClient().post(REQUEST_URL, {"login": member.user.username}, format="json")
    unknown = APIClient().post(REQUEST_URL, {"login": "nobody-has-this-login"}, format="json")
    assert known.status_code == unknown.status_code == 503
    assert known.data == unknown.data
    assert "ishlamayapti" in known.data["detail"]
    assert mail.outbox == []


def test_link_pages_answer_invalid_link_instead_of_a_server_error():
    client = APIClient()
    assert client.get(VERIFY_URL + "?token=any-token").data["valid"] is False
    confirmed = client.post(CONFIRM_URL, {"token": "any-token", "new_password": "AnotherStrongPass9"}, format="json")
    assert confirmed.status_code == 400


def test_owner_can_still_block_and_edit_an_employee(owner, tenant, member):
    client = APIClient()
    client.force_authenticate(owner)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    root = f"/api/v1/tenants/{tenant.pk}/employees/{member.pk}/"

    # Blocking revokes the account's links; that used to fail with AttributeError here.
    blocked = client.post(root + "account-status/", {"blocked": True, "reason": "Vaqtincha"}, format="json")
    assert blocked.status_code == 200, blocked.data
    member.user.refresh_from_db()
    assert member.user.is_active is False

    client.post(root + "account-status/", {"blocked": False, "reason": "Qaytdi"}, format="json")
    resent = client.post(root + "resend-invite/")
    assert resent.status_code == 502
    assert resent.data["reason"] == "service_unavailable" and "ishlamayapti" in resent.data["detail"]
