"""An account ID cannot be used to list accounts or to put a stranger on the staff list (audit SEC-14)."""
import pytest
from rest_framework.test import APIClient

from apps.accounts.models import Employee, User
from tests.factories import EmployeeFactory, OwnerFactory, TenantFactory, UserFactory

pytestmark = pytest.mark.django_db

HIRE_URL = "/api/v1/tenants/{tenant_id}/employees/hire/"


def hire(actor, tenant, **body):
    client = APIClient()
    client.force_authenticate(user=actor)
    return client.post(HIRE_URL.format(tenant_id=tenant.id), {"position": "Sotuvchi", **body}, format="json")


class TestAnOwnerNamingAnId:
    def test_a_stranger_cannot_be_put_on_the_staff_list_by_id(self, tenant, owner):
        stranger = UserFactory()
        response = hire(owner, tenant, target_user_id=stranger.id)
        assert response.status_code == 400
        assert not Employee.objects.filter(user=stranger).exists()

    def test_an_id_that_names_nobody_and_a_strangers_id_get_one_answer(self, tenant, owner):
        stranger = UserFactory()
        busy = UserFactory()
        EmployeeFactory(user=busy, tenant=TenantFactory(), is_active=True)
        missing = User.objects.order_by("-id").first().id + 1000

        answers = [hire(owner, tenant, target_user_id=value) for value in (stranger.id, busy.id, missing)]
        assert [answer.status_code for answer in answers] == [400, 400, 400]
        assert answers[0].data == answers[1].data == answers[2].data

    def test_somebody_who_worked_in_this_shop_can_be_taken_back_by_id(self, tenant, owner):
        former = UserFactory()
        EmployeeFactory(user=former, tenant=tenant, is_active=False)
        response = hire(owner, tenant, target_user_id=former.id)
        assert response.status_code == 201, response.data
        assert Employee.objects.filter(user=former, tenant=tenant, is_active=True).count() == 1

    def test_a_former_employee_of_another_shop_of_another_owner_is_a_stranger(self, tenant, owner):
        elsewhere = TenantFactory(owner=OwnerFactory())
        former = UserFactory()
        EmployeeFactory(user=former, tenant=elsewhere, is_active=False)
        assert hire(owner, tenant, target_user_id=former.id).status_code == 400
        assert not Employee.objects.filter(user=former, tenant=tenant).exists()

    def test_a_phone_number_still_adds_a_new_person(self, tenant, owner):
        response = hire(owner, tenant, phone_number="+998901112244")
        assert response.status_code == 201, response.data

    def test_the_phone_number_wins_when_both_are_sent(self, tenant, owner):
        stranger = UserFactory()
        response = hire(owner, tenant, phone_number="+998901112255", target_user_id=stranger.id)
        assert response.status_code == 201, response.data
        assert not Employee.objects.filter(user=stranger).exists()

    @pytest.mark.parametrize("value", [0, -1, "abc", "", None, [1], {"a": 1}, 1.5, 10**30])
    def test_a_malformed_id_is_a_client_error(self, tenant, owner, value):
        assert hire(owner, tenant, target_user_id=value).status_code == 400

    def test_neither_a_phone_nor_an_id_is_a_client_error(self, tenant, owner):
        assert hire(owner, tenant).status_code == 400


class TestAPlatformAdministrator:
    def test_may_name_any_account_as_before(self, tenant, platform_admin):
        target = UserFactory()
        response = hire(platform_admin, tenant, target_user_id=target.id)
        assert response.status_code == 201, response.data

    def test_gets_a_client_error_for_an_id_that_names_nobody(self, tenant, platform_admin):
        missing = User.objects.order_by("-id").first().id + 1000
        assert hire(platform_admin, tenant, target_user_id=missing).status_code == 400
