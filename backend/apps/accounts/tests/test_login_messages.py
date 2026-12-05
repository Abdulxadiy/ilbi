"""The sign-in answers a person reads are whole Uzbek sentences with a wait they can act on."""
import re
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from api.v1.accounts.views.misc import wait_text
from apps.accounts.services import login_throttle
from apps.tg_bot.identity import current_bot_id
from apps.tg_bot.models import TelegramContact
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

LOGIN_URL = "/api/v1/auth/admin-login/"
SEND_OTP_URL = "/api/v1/auth/admin-login/send-otp/"
VERIFY_URL = "/api/v1/auth/admin-login/verify-otp/"
CHANGE_WITH_OLD_URL = "/api/v1/auth/password-reset/change-with-old/"
PASSWORD = "CorrectHorseBatteryStaple1"
ADDRESS = "203.0.113.7"


@pytest.fixture(autouse=True)
def clean_redis():
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


@pytest.fixture
def staff(settings):
    settings.TELEGRAM_BOT_TOKEN = "123456789:unit-test-token"
    user = StaffFactory(password=PASSWORD)
    EmployeeFactory(user=user, tenant=TenantFactory(), is_active=True)
    TelegramContact.objects.create(phone_number=user.phone_number, chat_id="12345", bot_id=current_bot_id())
    return user


def login(client, user, password=PASSWORD):
    return client.post(LOGIN_URL, {"username": user.username, "password": password}, REMOTE_ADDR=ADDRESS)


@pytest.mark.parametrize(
    ("seconds", "text"),
    [(0, "1 soniya"), (1, "1 soniya"), (59, "59 soniya"), (60, "1 daqiqa"), (61, "2 daqiqa"), (3599, "60 daqiqa"),
     (3600, "1 soat"), (3601, "2 soat"), (86400, "24 soat")],
)
def test_wait_is_named_in_the_largest_unit_and_rounded_up(seconds, text):
    assert wait_text(seconds) == text


def test_each_lock_names_its_own_wait(staff):
    client = APIClient()
    # 5 wrong passwords lock for a minute, 3 more for an hour, 1 more for a day.
    for attempts, wait in ((5, r"\d+ soniyadan|1 daqiqadan"), (3, r"60 daqiqadan|1 soatdan"), (1, r"24 soatdan")):
        for _ in range(attempts):
            assert login(client, staff, "wrong").status_code == 401
        blocked = login(client, staff)
        assert blocked.status_code == 429
        detail = blocked.data["detail"]
        assert re.fullmatch(
            rf"Noto‘g‘ri urinishlar ko‘payib ketgani uchun kirish vaqtincha bloklandi\. ({wait}) keyin qayta urinib ko‘ring\.",
            detail,
        ), detail
        assert blocked.data["retry_after_seconds"] > 0
        login_throttle.redis_client.delete(login_throttle._lock_key(staff.username, ADDRESS))


def test_wrong_code_is_answered_in_uzbek(staff):
    client = APIClient()
    ticket = login(client, staff).data["login_ticket"]
    with patch("api.v1.accounts.views.misc.send_telegram_message", return_value=True):
        assert client.post(SEND_OTP_URL, {"login_ticket": ticket}).status_code == 200
    wrong = client.post(VERIFY_URL, {"login_ticket": ticket, "verification_code": "000000"})
    assert wrong.status_code == 401
    assert wrong.data["detail"] == "Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan."


def test_no_sign_in_answer_is_english_or_has_words_run_together(staff):
    client = APIClient()
    seen = [login(client, staff, "wrong").data["detail"]]
    for _ in range(4):
        login(client, staff, "wrong")
    seen.append(login(client, staff).data["detail"])
    staff.is_active = False
    staff.save(update_fields=["is_active"])
    login_throttle.redis_client.flushdb()
    seen.append(login(client, staff).data["detail"])
    for detail in seen:
        assert not re.search(r"\b(the|this|to|or|incorrect|attempts|access|blocked)\b", detail, re.I), detail
        assert not re.search(r"[a-z‘][A-Z]", detail), detail


def test_old_password_change_lock_names_a_readable_wait(staff):
    client = APIClient()
    payload = {"login": staff.username, "old_password": "wrong-old-password", "new_password": "AnotherStrongPass9"}
    for _ in range(5):
        client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=ADDRESS)
    for _ in range(3):
        login_throttle.redis_client.delete(login_throttle._lock_key(staff.username, ADDRESS))
        client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=ADDRESS)
    blocked = client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=ADDRESS)
    assert blocked.status_code == 429
    # An hour-long lock used to read "3600 soniyadan keyin".
    assert re.search(r"(60 daqiqadan|1 soatdan) keyin qayta urinib ko‘ring\.$", blocked.data["detail"]), blocked.data["detail"]
