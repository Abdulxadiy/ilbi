"""Admin sign-ins from a new device, login bans and seller profiles waiting for review."""

from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.accounts.services import login_throttle
from apps.platform_alerts import services
from apps.tenants.models import SellerProfile
from apps.tenants.seller_profile_service import SellerProfileService
from tests.otp_codes import sent_code

from .conftest import ADMIN_CHAT, messages

pytestmark = pytest.mark.django_db

PASSWORD = "CorrectHorseBatteryStaple1"
CHROME_WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"


@pytest.fixture(autouse=True)
def clean_redis():
    login_throttle.redis_client.flushdb()
    yield
    login_throttle.redis_client.flushdb()


class Request:
    def __init__(self, address, agent):
        self.META = {"REMOTE_ADDR": address, "HTTP_USER_AGENT": agent}


class TestAdminSignIn:
    def test_new_device_is_reported_once(self, linked_admin, queued):
        assert services.admin_signed_in(linked_admin, Request("203.0.113.7", CHROME_WINDOWS)) is True
        assert services.admin_signed_in(linked_admin, Request("203.0.113.7", CHROME_WINDOWS)) is False
        assert services.admin_signed_in(linked_admin, Request("198.51.100.4", FIREFOX_LINUX)) is True

        texts = [text for _chat, text in messages(queued)]
        assert len(texts) == 2
        assert "Chrome · Windows" in texts[0] and "203.0.113.7" in texts[0]
        assert "Firefox · Linux" in texts[1]

    def test_other_roles_are_not_reported(self, tenant, owner, queued, linked_admin):
        assert services.admin_signed_in(owner, Request("203.0.113.7", CHROME_WINDOWS)) is False
        queued.assert_not_called()

    def test_real_otp_login_reports_the_admin(self, linked_admin, queued, settings):
        linked_admin.set_password(PASSWORD)
        linked_admin.save(update_fields=["password"])
        client = APIClient(HTTP_USER_AGENT=CHROME_WINDOWS)
        with patch("api.v1.accounts.views.misc.send_telegram_message", return_value=True):
            ticket = client.post(
                "/api/v1/auth/admin-login/", {"username": linked_admin.username, "password": PASSWORD}
            ).data["login_ticket"]
            client.post("/api/v1/auth/admin-login/send-otp/", {"login_ticket": ticket})
        code = sent_code(linked_admin.phone_number)

        response = client.post(
            "/api/v1/auth/admin-login/verify-otp/", {"login_ticket": ticket, "verification_code": code}
        )

        assert response.status_code == 200
        [(chat_id, text)] = messages(queued)
        assert chat_id == ADMIN_CHAT
        assert "Admin hisobiga yangi qurilmadan kirildi" in text
        assert linked_admin.username in text

    @pytest.mark.parametrize(
        ("agent", "expected"),
        [
            ("Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120 Safari/537 Edg/120", "Edge · Windows"),
            ("Mozilla/5.0 (Windows NT 10.0) ILBI/1.15 Chrome/120 Electron/33 Safari/537", "ILBI ish stoli ilovasi · Windows"),
            ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17 Safari/604", "Safari · iPhone"),
            ("", "Noma’lum dastur · noma’lum tizim"),
        ],
    )
    def test_device_names(self, agent, expected):
        assert services.describe_device(agent) == expected


class TestLoginBan:
    def test_a_ban_is_reported(self, linked_admin, staff, queued):
        login_throttle._ban_permanently(f"user:{staff.pk}")

        [(_chat, text)] = messages(queued)
        assert "Hisob bloklandi" in text
        assert staff.username in text
        assert "https://ilbi.example/accounts" in text
        staff.refresh_from_db()
        assert staff.is_active is False

    def test_an_already_closed_account_is_not_reported_again(self, linked_admin, staff, queued):
        staff.is_active = False
        staff.save(update_fields=["is_active"])

        login_throttle._ban_permanently(f"user:{staff.pk}")

        queued.assert_not_called()


class TestSellerProfiles:
    def test_a_submitted_profile_is_reported_after_commit(
        self, linked_admin, tenant, owner, queued, django_capture_on_commit_callbacks
    ):
        with django_capture_on_commit_callbacks(execute=True):
            SellerProfileService.submit(
                owner=owner,
                values={
                    "legal_form": SellerProfile.LEGAL_FORM_MCHJ,
                    "official_name": "Baraka Savdo MChJ",
                    "tax_identifier": "301234567",
                },
            )

        [(_chat, text)] = messages(queued)
        assert "Sotuvchi profili tekshiruvni kutyapti" in text
        assert "Baraka Savdo MChJ" in text
        assert "https://ilbi.example/seller-profiles/review" in text
        assert "MChJ" in text
        assert "301234567" not in text
