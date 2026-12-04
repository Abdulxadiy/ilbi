"""One account per phone number, however the number is typed (audit SEC-13)."""
import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.accounts.models import Employee
from apps.accounts.services.employee_service import EmployeeService, EmployeeServiceError
from apps.accounts.services.phone_utils import PHONE_RULE, canonical_phone_number
from tests.factories import PlatformAdminFactory

pytestmark = pytest.mark.django_db

User = get_user_model()
HIRE_URL = "/api/v1/tenants/{tenant_id}/employees/hire/"
SPELLINGS = ("+998901112233", "998901112233", "+998 90 111 22 33", "+998 (90) 111-22-33", " 998-90-111-22-33 ")


@pytest.mark.parametrize("typed", SPELLINGS)
def test_every_spelling_is_the_same_number(typed):
    assert canonical_phone_number(typed) == "+998901112233"


@pytest.mark.parametrize("typed", ["+79161234567", "+1 (415) 555-0100", "+44 20 7946 0958"])
def test_numbers_of_other_countries_keep_their_plus_form(typed):
    assert canonical_phone_number(typed) == "+" + "".join(ch for ch in typed if ch.isdigit())


@pytest.mark.parametrize("typed", [
    "", "   ", "abc", "901112233", "+99890111223", "+9989011122334", "+998 90 111 22 3x",
    "+0998901112233", "++998901112233", "+998٩٠١١١٢٢٣٣", "+" + "9" * 16, "79161234567", None, 998901112233, ["+998901112233"],
])
def test_what_is_not_a_phone_number_is_refused(typed):
    assert canonical_phone_number(typed) is None


def test_hiring_the_same_person_under_another_spelling_creates_no_second_account(tenant, owner):
    client = APIClient()
    client.force_authenticate(user=owner)

    first = client.post(HIRE_URL.format(tenant_id=tenant.id), {"phone_number": "+998 (90) 111-22-33", "position": "Kassir"})
    again = client.post(HIRE_URL.format(tenant_id=tenant.id), {"phone_number": "998901112233", "position": "Kassir"})

    assert first.status_code == 201, first.json()
    assert first.json()["phone_number"] == "+998901112233"
    # The second spelling finds the same person, who is already employed here.
    assert again.status_code == 400
    assert "faol ishlayapti" in again.json()["detail"]
    assert list(User.objects.filter(phone_number__endswith="901112233").values_list("phone_number", flat=True)) == [
        "+998901112233"
    ]
    assert Employee.objects.filter(user__phone_number="+998901112233", is_active=True).count() == 1


@pytest.mark.parametrize("typed", ["abc", "901112233", "+99890111", "12345678901234567890", "+998٩٠١١١٢٢٣٣"])
def test_hire_names_the_phone_field_for_a_malformed_number(tenant, owner, typed):
    client = APIClient()
    client.force_authenticate(user=owner)
    before = User.objects.count()

    response = client.post(HIRE_URL.format(tenant_id=tenant.id), {"phone_number": typed, "position": "Kassir"})

    assert response.status_code == 400
    assert response.json()["phone_number"] == [PHONE_RULE]
    assert User.objects.count() == before


def test_an_overlong_position_is_a_field_error_not_a_server_error(tenant, owner):
    client = APIClient(raise_request_exception=False)
    client.force_authenticate(user=owner)

    response = client.post(
        HIRE_URL.format(tenant_id=tenant.id), {"phone_number": "+998901112233", "position": "K" * 101},
    )

    assert response.status_code == 400
    assert "position" in response.json()
    assert not User.objects.filter(phone_number="+998901112233").exists()
    assert client.post(
        HIRE_URL.format(tenant_id=tenant.id), {"phone_number": "+998901112233", "position": "K" * 100},
    ).status_code == 201


def test_the_service_refuses_a_malformed_number_from_any_caller(tenant, owner):
    with pytest.raises(EmployeeServiceError, match="xalqaro shaklda"):
        EmployeeService.hire(phone_number="not-a-number", tenant=tenant, hired_by=owner, role="staff")

    employee = EmployeeService.hire(phone_number="998 90 555 66 77", tenant=tenant, hired_by=owner, role="staff")
    assert employee.user.phone_number == "+998905556677"


def test_a_new_shop_owner_is_stored_under_the_canonical_number():
    client = APIClient()
    client.force_authenticate(user=PlatformAdminFactory())

    created = client.post("/api/v1/tenants/", {
        "name": "Telefon sinovi", "owner_phone_number": "+998 (90) 761-23-99", "owner_email": "owner-phone@example.com",
    }, format="json")
    malformed = client.post("/api/v1/tenants/", {
        "name": "Telefon sinovi 2", "owner_phone_number": "761-23-99", "owner_email": "owner-phone2@example.com",
    }, format="json")

    assert created.status_code == 201, created.json()
    assert User.objects.filter(phone_number="+998907612399", email="owner-phone@example.com").count() == 1
    assert malformed.status_code == 400
    assert malformed.json()["owner_phone_number"] == [PHONE_RULE]
