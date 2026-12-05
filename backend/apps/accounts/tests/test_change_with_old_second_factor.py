"""Changing a password with the old one needs the second factor too (audit SEC-09).

Before, the old password alone was enough: whoever learned it could change
it without ever passing Telegram verification, sign every device out and
lock the owner out of the account.
"""
from unittest.mock import patch

import pytest
from django.utils import timezone
from rest_framework.response import Response
from rest_framework.test import APIClient

from apps.accounts.services import daily_mfa, login_throttle
from apps.accounts.services import otp_services as otp
from apps.tg_bot.identity import current_bot_id
from apps.tg_bot.models import TelegramContact
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory
from tests.otp_codes import sent_code as sent_otp_code

pytestmark = pytest.mark.django_db

URL = "/api/v1/auth/password-reset/change-with-old/"
LOGIN_URL = "/api/v1/auth/admin-login/"
SEND_OTP_URL = "/api/v1/auth/admin-login/send-otp/"
OLD = "CorrectHorseBatteryStaple1"
NEW = "BrandNewSecret456!"


@pytest.fixture(autouse=True)
def clean_redis():
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


@pytest.fixture(autouse=True)
def telegram(settings):
    settings.TELEGRAM_BOT_TOKEN = "123456789:unit-test-token"
    with patch("api.v1.accounts.views.misc.send_telegram_message", return_value=True) as mock:
        yield mock


@pytest.fixture
def staff(db):
    user = StaffFactory(password=OLD)
    EmployeeFactory(user=user, tenant=TenantFactory(), is_active=True)
    TelegramContact.objects.create(phone_number=user.phone_number, chat_id="12345", bot_id=current_bot_id())
    return user


def ask(client, user, **extra):
    return client.post(URL, {"login": user.username, "old_password": OLD, "new_password": NEW, **extra}, format="json")


def sent_code(user):
    return sent_otp_code(user.phone_number)


def unchanged(user, version):
    user.refresh_from_db()
    return user.check_password(OLD) and user.token_version == version


class TestTheCodeIsRequired:
    def test_the_old_password_alone_changes_nothing_and_sends_a_code(self, staff, telegram):
        version = staff.token_version
        response = ask(APIClient(), staff)

        assert response.status_code == 428
        assert response.data["error"] == "otp_required"
        assert unchanged(staff, version)
        assert telegram.call_count == 1
        code = sent_code(staff)
        assert code and code not in str(response.data)
        assert staff.phone_number not in str(response.data)
        assert response.data["phone_hint"] and response.data["phone_hint"] != staff.phone_number

    def test_the_code_completes_the_change_once(self, staff):
        version = staff.token_version
        client = APIClient()
        ask(client, staff)
        code = sent_code(staff)

        response = ask(client, staff, verification_code=code)
        assert response.status_code == 200
        staff.refresh_from_db()
        assert staff.check_password(NEW)
        assert staff.token_version == version + 1
        assert sent_code(staff) is None

        again = client.post(
            URL, {"login": staff.username, "old_password": NEW, "new_password": OLD + "x", "verification_code": code},
            format="json",
        )
        assert again.status_code == 400
        staff.refresh_from_db()
        assert staff.check_password(NEW)

    def test_a_wrong_code_changes_nothing_and_is_charged_to_the_account(self, staff):
        version = staff.token_version
        client = APIClient()
        ask(client, staff)
        wrong = "000000" if sent_code(staff) != "000000" else "111111"

        response = ask(client, staff, verification_code=wrong)
        assert response.status_code == 400
        assert response.data["error"] == "invalid_otp"
        assert unchanged(staff, version)
        assert login_throttle.redis_client.get(login_throttle._attempts_key(staff.username)) == "1"

    def test_guessing_the_code_burns_it(self, staff):
        version = staff.token_version
        client = APIClient()
        ask(client, staff)
        code = sent_code(staff)
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(otp.MAX_ATTEMPTS):
            ask(client, staff, verification_code=wrong)
        login_throttle.redis_client.delete(*login_throttle.redis_client.keys("admin_login:*"))

        assert ask(client, staff, verification_code=code).status_code == 400
        assert unchanged(staff, version)

    def test_a_code_alone_is_worth_nothing_without_the_password(self, staff, telegram):
        version = staff.token_version
        client = APIClient()
        ask(client, staff)
        code = sent_code(staff)
        telegram.reset_mock()

        response = client.post(
            URL, {"login": staff.username, "old_password": "wrong", "new_password": NEW, "verification_code": code},
            format="json",
        )
        assert response.status_code == 400
        assert "error" not in response.data
        assert unchanged(staff, version)
        assert sent_code(staff) == code, "a wrong password must not even reach the code check"
        assert telegram.call_count == 0

    @pytest.mark.parametrize("login", ["nobody-here", "+998000000000"])
    def test_an_unknown_login_gets_no_code_and_the_usual_answer(self, staff, telegram, login):
        response = APIClient().post(URL, {"login": login, "old_password": OLD, "new_password": NEW}, format="json")
        known = APIClient().post(URL, {"login": staff.username, "old_password": "wrong", "new_password": NEW}, format="json")
        assert response.status_code == known.status_code == 400
        assert response.data == known.data
        assert telegram.call_count == 0

    def test_no_telegram_no_change(self, staff, telegram):
        version = staff.token_version
        TelegramContact.objects.all().delete()
        response = ask(APIClient(), staff)
        assert response.status_code == 404
        assert response.data["error"] == "telegram_contact_not_found"
        assert unchanged(staff, version)
        assert telegram.call_count == 0

    def test_a_failed_delivery_is_reported_and_leaves_no_code(self, staff, telegram):
        version = staff.token_version
        telegram.return_value = False
        response = ask(APIClient(), staff)
        assert response.status_code == 502
        assert response.data["error"] == "telegram_send_failed"
        assert sent_code(staff) is None
        assert unchanged(staff, version)

    def test_a_code_sent_moments_ago_is_reused_instead_of_flooding_telegram(self, staff, telegram):
        client = APIClient()
        ticket = client.post(LOGIN_URL, {"username": staff.username, "password": OLD}, format="json").data["login_ticket"]
        assert client.post(SEND_OTP_URL, {"login_ticket": ticket}, format="json").status_code == 200
        code = sent_code(staff)
        assert telegram.call_count == 1

        response = ask(client, staff)
        assert response.status_code == 428
        assert response.data["error"] == "otp_required"
        assert response.data["retry_after_seconds"] > 0
        assert telegram.call_count == 1
        assert sent_code(staff) == code
        assert ask(client, staff, verification_code=code).status_code == 200

    @pytest.mark.parametrize("code", ["12345", "1234567", "abcdef", "12 456", "", None, ["123456"], {"a": 1}])
    def test_a_malformed_code_is_a_field_error(self, staff, code):
        version = staff.token_version
        response = ask(APIClient(), staff, verification_code=code)
        assert response.status_code == 400
        assert unchanged(staff, version)


class TestTheSameExceptionsAsSigningIn:
    def _trusted_browser(self, user):
        client = APIClient()
        marked = daily_mfa.remember_browser(Response(), user, int(timezone.now().timestamp()))
        client.cookies = marked.cookies
        return client

    def test_a_browser_verified_today_needs_no_new_code(self, staff, telegram):
        version = staff.token_version
        response = ask(self._trusted_browser(staff), staff)
        assert response.status_code == 200
        staff.refresh_from_db()
        assert staff.check_password(NEW) and staff.token_version == version + 1
        assert telegram.call_count == 0

    def test_another_accounts_browser_proof_does_not_count(self, staff):
        other = StaffFactory(password=OLD)
        version = staff.token_version
        response = ask(self._trusted_browser(other), staff)
        assert response.status_code == 428
        assert unchanged(staff, version)

    def test_a_proof_from_before_the_last_security_change_does_not_count(self, staff):
        client = self._trusted_browser(staff)
        staff.token_version += 1
        staff.save(update_fields=["token_version"])
        response = ask(client, staff)
        assert response.status_code == 428
        assert unchanged(staff, staff.token_version)

    def test_a_trusted_browser_without_telegram_still_cannot_change(self, staff):
        client = self._trusted_browser(staff)
        TelegramContact.objects.all().delete()
        assert ask(client, staff).status_code == 404
