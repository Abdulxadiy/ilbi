"""
A stranger who only knows a username must not be able to lock or ban the
real owner (audit SEC-01).

Password-step failures are charged to the client address that caused
them; OTP-step failures, which already require the password, stay
account-wide and keep the 5/3/1 -> ban escalation covered by
test_admin_login_views.py.
"""
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.accounts.services import login_throttle
from apps.accounts.services import otp_services as otp
from apps.core.utils.client_ip import client_bucket, client_ip
from apps.tg_bot.identity import current_bot_id
from apps.tg_bot.models import TelegramContact
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

ADMIN_LOGIN_URL = "/api/v1/auth/admin-login/"
SEND_OTP_URL = "/api/v1/auth/admin-login/send-otp/"
VERIFY_URL = "/api/v1/auth/admin-login/verify-otp/"
CHANGE_WITH_OLD_URL = "/api/v1/auth/password-reset/change-with-old/"
PASSWORD = "CorrectHorseBatteryStaple1"
STRANGER = "198.51.100.7"
OWNER = "203.0.113.9"


@pytest.fixture(autouse=True)
def clean_redis():
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


@pytest.fixture(autouse=True)
def mock_telegram_send(settings):
    settings.TELEGRAM_BOT_TOKEN = "123456789:unit-test-token"
    with patch("api.v1.accounts.views.misc.send_telegram_message", return_value=True) as mock:
        yield mock


@pytest.fixture
def api_client():
    return APIClient()


@pytest.fixture
def staff(db):
    user = StaffFactory(password=PASSWORD)
    EmployeeFactory(user=user, tenant=TenantFactory(), is_active=True)
    TelegramContact.objects.create(phone_number=user.phone_number, chat_id="12345", bot_id=current_bot_id())
    return user


def _login(api_client, username, password, address, **extra):
    return api_client.post(
        ADMIN_LOGIN_URL, {"username": username, "password": password}, REMOTE_ADDR=address, **extra
    )


def _expire_client_lock(username, address):
    login_throttle.redis_client.delete(login_throttle._lock_key(username, address))


class TestPasswordStepIsChargedToTheClient:
    def test_stranger_locks_only_their_own_address(self, api_client, staff):
        for _ in range(5):
            assert _login(api_client, staff.username, "wrong", STRANGER).status_code == 401

        blocked = _login(api_client, staff.username, PASSWORD, STRANGER)
        assert blocked.status_code == 429
        assert 0 < blocked.data["retry_after_seconds"] <= 60

        owner = _login(api_client, staff.username, PASSWORD, OWNER)
        assert owner.status_code == 200
        assert owner.data["login_ticket"]
        assert login_throttle.is_locked(staff.username) == (False, 0)

    def test_three_full_cycles_from_one_address_never_ban(self, staff):
        for _ in range(3):
            for failures in (5, 3, 1):
                for _ in range(failures):
                    login_throttle.register_failure(staff.username, STRANGER)
                locked, _ = login_throttle.is_locked(staff.username, STRANGER)
                assert locked is True
                _expire_client_lock(staff.username, STRANGER)

        staff.refresh_from_db()
        assert staff.is_active is True
        assert login_throttle.redis_client.get(login_throttle._strikes_key(staff.username)) is None
        assert login_throttle.is_locked(staff.username, OWNER) == (False, 0)

    def test_final_client_stage_is_a_day_long_lock_without_a_strike(self, staff):
        for failures in (5, 3):
            for _ in range(failures):
                login_throttle.register_failure(staff.username, STRANGER)
            _expire_client_lock(staff.username, STRANGER)
        login_throttle.register_failure(staff.username, STRANGER)

        locked, remaining = login_throttle.is_locked(staff.username, STRANGER)
        assert locked is True
        assert 86000 < remaining <= 86400
        assert login_throttle.redis_client.get(login_throttle._strikes_key(staff.username)) is None

    def test_unknown_username_is_throttled_per_client_too(self, api_client):
        for _ in range(5):
            assert _login(api_client, "no-such-user", "wrong", STRANGER).status_code == 401
        assert _login(api_client, "no-such-user", "wrong", STRANGER).status_code == 429
        assert _login(api_client, "no-such-user", "wrong", OWNER).status_code == 401

    def test_client_written_forwarded_prefix_cannot_move_the_bucket(self, api_client, staff):
        for index in range(5):
            response = _login(
                api_client, staff.username, "wrong", "172.31.0.1",
                HTTP_X_FORWARDED_FOR=f"10.9.8.{index}, {STRANGER}",
            )
            assert response.status_code == 401

        spoofed = _login(
            api_client, staff.username, PASSWORD, "172.31.0.1", HTTP_X_FORWARDED_FOR=f"{OWNER}, {STRANGER}"
        )
        assert spoofed.status_code == 429

    def test_ipv6_neighbours_share_one_bucket(self, api_client, staff):
        for index in range(5):
            assert _login(api_client, staff.username, "wrong", f"2001:db8:1:2::{index + 1}").status_code == 401

        assert _login(api_client, staff.username, PASSWORD, "2001:db8:1:2:ffff::99").status_code == 429
        assert _login(api_client, staff.username, PASSWORD, "2001:db8:1:3::1").status_code == 200

    def test_stage_state_expires_instead_of_living_forever(self, staff):
        for _ in range(5):
            login_throttle.register_failure(staff.username, STRANGER)

        ttl = login_throttle.redis_client.ttl(login_throttle._stage_key(staff.username, STRANGER))
        assert 0 < ttl <= 7 * 86400


class TestOtpStepStaysAccountWide:
    def test_wrong_codes_lock_every_address(self, api_client, staff):
        ticket = _login(api_client, staff.username, PASSWORD, STRANGER).data["login_ticket"]
        assert api_client.post(SEND_OTP_URL, {"login_ticket": ticket}, REMOTE_ADDR=STRANGER).status_code == 200
        real_code = otp.redis_client.get(otp._otp_key(staff.phone_number))
        wrong_code = "000000" if real_code != "000000" else "111111"

        statuses = []
        for _ in range(5):
            response = api_client.post(
                VERIFY_URL, {"login_ticket": ticket, "verification_code": wrong_code}, REMOTE_ADDR=STRANGER
            )
            statuses.append(response.status_code)
            if response.status_code != 401 or response.data.get("error") == "invalid_or_expired_login_ticket":
                break
        # However many of those the per-code limit let through, charge the
        # rest directly: five second-factor failures in total.
        for _ in range(5 - statuses.count(401)):
            login_throttle.register_failure(staff.username)

        locked, _ = login_throttle.is_locked(staff.username)
        assert locked is True
        assert _login(api_client, staff.username, PASSWORD, OWNER).status_code == 429

    def test_owner_login_does_not_unlock_the_stranger(self, api_client, staff):
        for _ in range(5):
            _login(api_client, staff.username, "wrong", STRANGER)

        ticket = _login(api_client, staff.username, PASSWORD, OWNER).data["login_ticket"]
        api_client.post(SEND_OTP_URL, {"login_ticket": ticket}, REMOTE_ADDR=OWNER)
        code = otp.redis_client.get(otp._otp_key(staff.phone_number))
        verified = api_client.post(
            VERIFY_URL, {"login_ticket": ticket, "verification_code": code}, REMOTE_ADDR=OWNER
        )

        assert verified.status_code == 200
        assert login_throttle.is_locked(staff.username, OWNER) == (False, 0)
        assert login_throttle.is_locked(staff.username, STRANGER)[0] is True


class TestResets:
    def test_administrative_reset_clears_every_client(self, staff):
        for address in (STRANGER, OWNER, "2001:db8::1"):
            for _ in range(5):
                login_throttle.register_failure(staff.username, address)
        for _ in range(5):
            login_throttle.register_failure(staff.username)

        login_throttle.register_success(staff.username)

        for address in (STRANGER, OWNER, "2001:db8::1", None):
            assert login_throttle.is_locked(staff.username, address) == (False, 0)
        assert login_throttle.redis_client.keys("admin_login:*") == []

    def test_password_change_with_old_password_keeps_account_strikes(self, api_client, staff):
        login_throttle.redis_client.set(login_throttle._strikes_key(staff.username), 2)
        login_throttle.redis_client.set(login_throttle._stage_key(staff.username), 2)
        for _ in range(2):
            login_throttle.register_failure(staff.username, OWNER)

        payload = {"login": staff.username, "old_password": PASSWORD, "new_password": "BrandNewSecret456!"}
        assert api_client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=OWNER).status_code == 428
        code = otp.redis_client.get(otp._otp_key(staff.phone_number))
        response = api_client.post(CHANGE_WITH_OLD_URL, {**payload, "verification_code": code}, REMOTE_ADDR=OWNER)

        assert response.status_code == 200
        assert login_throttle.redis_client.get(login_throttle._strikes_key(staff.username)) == "2"
        assert login_throttle.redis_client.get(login_throttle._stage_key(staff.username)) == "2"
        assert login_throttle.redis_client.get(login_throttle._attempts_key(staff.username, OWNER)) is None

    def test_wrong_old_password_locks_only_the_guessing_address(self, api_client, staff):
        payload = {"login": staff.username, "old_password": "wrong", "new_password": "BrandNewSecret456!"}
        for _ in range(5):
            assert api_client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=STRANGER).status_code == 400

        assert api_client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=STRANGER).status_code == 429
        assert api_client.post(CHANGE_WITH_OLD_URL, payload, REMOTE_ADDR=OWNER).status_code == 400
        staff.refresh_from_db()
        assert staff.check_password(PASSWORD)


class TestClientAddress:
    class _Request:
        def __init__(self, **meta):
            self.META = meta

    def test_only_the_proxy_written_entry_is_trusted(self):
        request = self._Request(HTTP_X_FORWARDED_FOR="1.2.3.4, 198.51.100.7", REMOTE_ADDR="172.31.0.1")
        assert client_ip(request) == "198.51.100.7"

    def test_falls_back_to_the_socket_address(self):
        assert client_ip(self._Request(REMOTE_ADDR="203.0.113.9")) == "203.0.113.9"
        assert client_ip(self._Request(HTTP_X_FORWARDED_FOR="not-an-address", REMOTE_ADDR="203.0.113.9")) == "203.0.113.9"
        assert client_ip(self._Request()) == "unknown"

    def test_bucket_groups_what_one_subscriber_controls(self):
        assert client_bucket("203.0.113.9") == "203.0.113.9"
        assert client_bucket("2001:db8:1:2:aaaa::1") == client_bucket("2001:db8:1:2::ffff") == "2001:db8:1:2::/64"
        assert client_bucket("::ffff:203.0.113.9") == "203.0.113.9"
        assert client_bucket("garbage") == client_bucket(None) == "unknown"
