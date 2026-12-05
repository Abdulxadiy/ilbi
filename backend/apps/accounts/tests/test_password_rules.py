"""A refused password says why in Uzbek (audit CODE-05).

Django's rules still decide. Before, their reasons reached users in English
("This password is too common.") in all three places a password is chosen:
the profile, the old-password change and the reset or invitation link.
"""

import pytest
from django.core.exceptions import ValidationError
from rest_framework.test import APIClient

from api.v1.accounts.views.misc import issue_tokens
from apps.accounts.services import login_throttle, password_reset_service
from apps.accounts.services.password_rules import password_problems
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

OLD = "BeforeChangeSynthetic785!"
COMMON_AND_NUMERIC = "12345678901"
SAYS_COMMON = "Bu parol juda keng tarqalgan, boshqasini tanlang."
SAYS_NUMERIC = "Parol faqat raqamlardan iborat bo‘lmasligi kerak."


@pytest.fixture
def staff():
    user = StaffFactory(
        username="akmal_savdo", first_name="Dilshodbek", last_name="Qodirov",
        email="sotuvchi.bek@example.com", password=OLD,
    )
    EmployeeFactory(user=user, tenant=TenantFactory(), is_active=True)
    return user


@pytest.fixture
def clean_redis():
    # Sign-in failures are counted per client address, shared by every test.
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


class NoLetterQ:
    """A rule this project has no words for."""

    def validate(self, password, user=None):
        if "q" in password:
            raise ValidationError("No q, please.", code="no_q")

    def get_help_text(self):
        return "No q."


class TestEachRuleInUzbek:
    def test_too_short(self):
        assert password_problems("Ab1!x") == ["Parol kamida 8 ta belgidan iborat bo‘lishi kerak."]

    def test_too_common(self):
        assert password_problems("password1") == [SAYS_COMMON]

    def test_digits_only(self):
        assert password_problems("90817263545") == [SAYS_NUMERIC]

    def test_every_broken_rule_is_named(self):
        assert password_problems(COMMON_AND_NUMERIC) == [SAYS_COMMON, SAYS_NUMERIC]

    @pytest.mark.parametrize(
        ("password", "says"),
        [
            ("akmal_savdo1", "Parol loginingizga juda o‘xshash."),
            ("dilshodbek7", "Parol ismingizga juda o‘xshash."),
            ("qodirov2026", "Parol familiyangizga juda o‘xshash."),
            ("sotuvchi.bek", "Parol elektron pochtangizga juda o‘xshash."),
        ],
    )
    def test_too_close_to_the_account(self, staff, password, says):
        assert password_problems(password, staff) == [says]

    def test_a_good_password_has_no_problems(self, staff):
        assert password_problems("Tog‘dagi-Yo‘l-2026!", staff) == []

    def test_a_rule_without_uzbek_words_keeps_its_own(self, settings):
        settings.AUTH_PASSWORD_VALIDATORS = [{"NAME": f"{__name__}.NoLetterQ"}]
        assert password_problems("quiet-river-77") == ["No q, please."]


class TestEveryPlaceAPasswordIsChosen:
    def test_profile(self, staff):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(staff)['access']}")

        response = client.post(
            "/api/v1/auth/change-password/", {"old_password": OLD, "new_password": COMMON_AND_NUMERIC}, format="json"
        )

        body = response.json()
        assert response.status_code == 400
        assert body["code"] == "weak_password"
        assert body["new_password"] == [SAYS_COMMON, SAYS_NUMERIC]
        assert body["detail"] == f"{SAYS_COMMON} {SAYS_NUMERIC}"
        staff.refresh_from_db()
        assert staff.check_password(OLD)

    def test_old_password_change(self, staff, clean_redis):
        response = APIClient().post(
            "/api/v1/auth/password-reset/change-with-old/",
            {"login": staff.username, "old_password": OLD, "new_password": "akmal_savdo1"},
            format="json",
        )

        assert response.status_code == 400
        assert response.data == {"detail": "Parol loginingizga juda o‘xshash."}
        staff.refresh_from_db()
        assert staff.check_password(OLD)

    def test_reset_link(self, staff):
        token = password_reset_service.generate_reset_token()
        password_reset_service.store_reset_token(token, staff.id, purpose="reset_password")

        response = APIClient().post(
            "/api/v1/auth/password-reset/confirm/", {"token": token, "new_password": "password1"}, format="json"
        )

        assert response.status_code == 400
        assert response.data == {"detail": SAYS_COMMON}
        staff.refresh_from_db()
        assert staff.check_password(OLD)
        # A refused password does not spend the link.
        assert password_reset_service.peek_reset_token(token) is not None
