"""One recovery address serves one account (audit SEC-12)."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.services import password_reset_service
from apps.accounts.services.email_utils import EMAIL_TAKEN, email_taken_by_another
from apps.accounts.services.employee_service import EmployeeService, EmployeeServiceError
from tests.factories import EmployeeFactory, PlatformAdminFactory, StaffFactory, TenantFactory, UserFactory

pytestmark = pytest.mark.django_db

User = get_user_model()
PROFILE_URL = "/api/v1/auth/profile/"
COMPLETE_URL = "/api/v1/auth/complete-profile/"
HIRE_URL = "/api/v1/tenants/{tenant_id}/employees/hire/"


def signed_in(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.fixture
def holder():
    return UserFactory(email="Holder@Example.com")


def test_conflict_ignores_letter_case_and_the_account_itself(holder):
    other = UserFactory(email="")

    assert email_taken_by_another("holder@example.COM", other) is True
    assert email_taken_by_another(" holder@example.com ", None) is True
    assert email_taken_by_another("HOLDER@example.com", holder) is False
    assert email_taken_by_another("free@example.com", other) is False
    assert email_taken_by_another("", other) is False
    assert email_taken_by_another(None, other) is False


@pytest.mark.parametrize("url, method", [(PROFILE_URL, "patch"), (COMPLETE_URL, "post")])
def test_profile_refuses_an_address_of_another_account(holder, url, method):
    user = UserFactory(email="mine@example.com")

    response = getattr(signed_in(user), method)(url, {"email": "holder@example.com"}, format="json")

    assert response.status_code == 400
    assert response.json()["email"] == [EMAIL_TAKEN]
    user.refresh_from_db()
    assert user.email == "mine@example.com"


@pytest.mark.parametrize("url, method", [(PROFILE_URL, "patch"), (COMPLETE_URL, "post")])
def test_profile_accepts_a_free_address_and_its_own_in_another_case(url, method):
    user = UserFactory(email="mine@example.com")
    client = signed_in(user)

    assert getattr(client, method)(url, {"email": "MINE@example.com"}, format="json").status_code == 200
    assert getattr(client, method)(url, {"email": "new@example.com"}, format="json").status_code == 200
    user.refresh_from_db()
    assert user.email == "new@example.com"


def test_two_accounts_that_already_share_an_address_can_still_edit_their_profiles(holder):
    """Addresses doubled before this rule must not lock anyone out of their profile."""
    twin = UserFactory()
    User.objects.filter(pk=twin.pk).update(email="holder@example.com")
    twin.refresh_from_db()

    response = signed_in(twin).patch(PROFILE_URL, {"email": "holder@example.com", "first_name": "Ali"}, format="json")

    assert response.status_code == 200
    twin.refresh_from_db()
    assert twin.first_name == "Ali"


def test_complete_profile_keeps_what_the_form_did_not_send():
    user = UserFactory(first_name="Ali", last_name="Valiyev", email="mine@example.com")

    response = signed_in(user).post(COMPLETE_URL, {"contact_phone": "+998901234567"}, format="json")

    assert response.status_code == 200
    user.refresh_from_db()
    assert (user.first_name, user.last_name, user.email) == ("Ali", "Valiyev", "mine@example.com")
    assert user.profile_completed is True


def test_complete_profile_still_clears_a_field_sent_empty():
    user = UserFactory(first_name="Ali", last_name="Valiyev", email="mine@example.com")

    signed_in(user).post(COMPLETE_URL, {"first_name": "Vali", "last_name": ""}, format="json")

    user.refresh_from_db()
    assert (user.first_name, user.last_name, user.email) == ("Vali", "", "mine@example.com")


def test_a_new_address_retires_links_mailed_to_the_old_one():
    staff = StaffFactory(email="old@example.com")
    EmployeeFactory(user=staff, tenant=TenantFactory(), is_active=True)
    token = password_reset_service.generate_reset_token()
    password_reset_service.store_reset_token(token, staff.id)
    client = signed_in(staff)

    client.patch(PROFILE_URL, {"email": "OLD@example.com", "first_name": "Ali"}, format="json")
    assert password_reset_service.peek_reset_token(token) is not None  # same address: nothing to retire

    client.patch(PROFILE_URL, {"email": "new@example.com"}, format="json")
    assert password_reset_service.peek_reset_token(token) is None


def test_hiring_cannot_put_one_address_on_a_second_account(holder, tenant, owner):
    response = signed_in(owner).post(
        HIRE_URL.format(tenant_id=tenant.id),
        {"phone_number": "+998901112244", "email": "holder@example.com", "position": "Kassir"},
        format="json",
    )

    assert response.status_code == 400
    assert response.json()["detail"] == EMAIL_TAKEN
    assert not User.objects.filter(phone_number="+998901112244").exists()

    existing_without_address = UserFactory(email="")
    with pytest.raises(EmployeeServiceError, match="boshqa hisobga"):
        EmployeeService.hire(
            target_user=existing_without_address, email="HOLDER@example.com", tenant=tenant, hired_by=owner, role="staff",
        )
    existing_without_address.refresh_from_db()
    assert not existing_without_address.email


def test_hiring_the_holder_of_the_address_still_works(holder, tenant, owner):
    response = signed_in(owner).post(
        HIRE_URL.format(tenant_id=tenant.id),
        {"phone_number": holder.phone_number, "email": "holder@example.com", "position": "Kassir"},
        format="json",
    )

    assert response.status_code == 201, response.json()


def test_a_new_shop_cannot_reuse_an_address_for_another_owner(holder):
    client = signed_in(PlatformAdminFactory())

    response = client.post("/api/v1/tenants/", {
        "name": "Email sinovi", "owner_phone_number": "+998907612388", "owner_email": "holder@example.com",
    }, format="json")

    assert response.status_code == 400, response.json()
    assert EMAIL_TAKEN in str(response.json())
    assert not User.objects.filter(phone_number="+998907612388").exists()
