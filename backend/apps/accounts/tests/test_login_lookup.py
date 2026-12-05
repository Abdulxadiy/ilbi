"""Sign-in, its throttle and password reset find an account the same way (audit SEC-17)."""
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.accounts.services import login_throttle
from apps.accounts.services.login_lookup import find_login_user
from apps.tg_bot.identity import current_bot_id
from apps.tg_bot.models import TelegramContact
from tests.factories import StaffFactory

pytestmark = pytest.mark.django_db

ADMIN_LOGIN_URL = "/api/v1/auth/admin-login/"
PASSWORD = "CorrectHorseBatteryStaple1"


@pytest.fixture(autouse=True)
def clean_redis():
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


def test_a_username_is_found_in_any_letter_case():
    user = StaffFactory(username="kassir.ali")
    assert find_login_user("kassir.ali") == user
    assert find_login_user("  Kassir.Ali ") == user


def test_an_exact_username_wins_over_one_that_differs_by_case():
    lower = StaffFactory(username="sotuvchi")
    upper = StaffFactory(username="Sotuvchi")
    assert find_login_user("sotuvchi") == lower
    assert find_login_user("Sotuvchi") == upper
    # Neither is meant exactly, so neither is guessed.
    assert find_login_user("SOTUVCHI") is None


def test_a_phone_number_may_be_typed_with_spaces_and_dashes():
    user = StaffFactory(phone_number="+998901112233")
    assert find_login_user("+998 90 111-22-33") == user
    assert find_login_user("998901112233") == user


def test_an_email_counts_only_when_one_account_has_it():
    user = StaffFactory(email="ali@example.com")
    assert find_login_user("ALI@example.com") == user
    StaffFactory(email="ali@example.com")
    assert find_login_user("ali@example.com") is None
    assert find_login_user("") is None


def test_sign_in_accepts_another_letter_case_of_the_username(settings):
    settings.TELEGRAM_BOT_TOKEN = "123456789:unit-test-token"
    user = StaffFactory(username="kassir.vali", password=PASSWORD)
    TelegramContact.objects.create(phone_number=user.phone_number, chat_id="12345", bot_id=current_bot_id())
    response = APIClient().post(ADMIN_LOGIN_URL, {"username": "Kassir.Vali", "password": PASSWORD})
    assert response.status_code == 200, response.data
    assert response.data["login_ticket"]


def test_every_spelling_of_one_account_shares_one_failure_count():
    user = StaffFactory(username="kassir.olim", phone_number="+998907776655", password=PASSWORD)
    client = APIClient()
    for login in ("kassir.olim", "KASSIR.OLIM", "+998 90 777-66-55"):
        response = client.post(ADMIN_LOGIN_URL, {"username": login, "password": "wrong"}, REMOTE_ADDR="203.0.113.5")
        assert response.status_code == 401
    assert login_throttle._subject("Kassir.Olim") == login_throttle._subject("+998907776655") == f"user:{user.pk}"


def test_an_unknown_login_still_spends_one_password_hash():
    # Otherwise the answer for a login that does not exist comes back faster
    # than for a real one with a wrong password, which tells them apart.
    with patch.object(User, "set_password", autospec=True) as hashed:
        response = APIClient().post(ADMIN_LOGIN_URL, {"username": "no-such-person", "password": "whatever"})
    assert response.status_code == 401
    assert hashed.call_count == 1
    assert hashed.call_args.args[1] == "whatever"
