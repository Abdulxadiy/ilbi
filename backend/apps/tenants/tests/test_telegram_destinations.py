"""
The official bot only posts where a shop may legitimately send it
(audit SEC-03): to a group or a channel, never to a stranger's private
chat, with shop-written text made inert and at a bounded pace.
"""
from unittest.mock import patch

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.tg_bot.destinations import escape_markdown, is_group_destination
from tests.factories import EmployeeFactory, OwnerFactory, TenantFactory

pytestmark = pytest.mark.django_db

SETTINGS_URL = "/api/v1/tenants/current/"
TEST_TELEGRAM_URL = f"{SETTINGS_URL}test-telegram/"
DAILY_REPORT_URL = f"{SETTINGS_URL}send-report-now/"
LOW_STOCK_REPORT_URL = f"{SETTINGS_URL}send-low-stock-report-now/"
GROUP = "-1001234567890"
PRIVATE_CHAT = "123456789"


@pytest.fixture(autouse=True)
def fresh_throttle_history():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def client(owner, tenant):
    api_client = APIClient()
    api_client.force_authenticate(user=owner)
    return api_client


@pytest.fixture
def send():
    with patch("apps.tg_bot.services.send_telegram_message", return_value=True) as mock:
        yield mock


class TestDestinationRule:
    @pytest.mark.parametrize("value", [GROUP, "-42", "@ilbi_shop", " -100555 "])
    def test_groups_and_channels_are_accepted(self, value):
        assert is_group_destination(value) is True

    @pytest.mark.parametrize("value", [PRIVATE_CHAT, "0", "-0", "-", "@abc", "https://t.me/x", "", None, 5, ["-1"]])
    def test_private_chats_and_malformed_values_are_refused(self, value):
        assert is_group_destination(value) is False

    def test_shop_written_text_cannot_carry_markdown(self):
        assert escape_markdown("[Sovg'a](http://evil.example) *bold* _i_ `c`") == (
            "\\[Sovg'a](http://evil.example) \\*bold\\* \\_i\\_ \\`c\\`"
        )


class TestTestMessage:
    def test_private_chat_in_the_request_is_refused_and_nothing_is_sent(self, client, send):
        response = client.post(TEST_TELEGRAM_URL, {"telegram_group_id": PRIVATE_CHAT})

        assert response.status_code == 400
        assert "Shaxsiy chat" in response.data["detail"]
        send.assert_not_called()

    @pytest.mark.parametrize("value", [123456789, ["-100"], {"id": "-100"}, True])
    def test_non_text_destination_is_a_client_error(self, client, send, value):
        response = client.post(TEST_TELEGRAM_URL, {"telegram_group_id": value}, format="json")

        assert response.status_code == 400
        send.assert_not_called()

    def test_group_in_the_request_receives_the_message(self, client, send):
        response = client.post(TEST_TELEGRAM_URL, {"telegram_group_id": GROUP})

        assert response.status_code == 200
        assert [call.args[0] for call in send.call_args_list] == [GROUP]

    def test_shop_name_is_escaped_in_the_message(self, client, send, tenant):
        tenant.name = "[Parolni yangilang](http://evil.example) *ILBI*"
        tenant.telegram_group_id = GROUP
        tenant.save(update_fields=["name", "telegram_group_id"])

        assert client.post(TEST_TELEGRAM_URL, {}).status_code == 200

        text = send.call_args.args[1]
        assert "\\[Parolni yangilang](http://evil.example) \\*ILBI\\*" in text
        assert "[Parolni yangilang](" not in text.replace("\\[", "")

    def test_destination_saved_before_the_rule_keeps_working(self, client, send, tenant):
        tenant.telegram_group_id = PRIVATE_CHAT
        tenant.save(update_fields=["telegram_group_id"])

        assert client.post(TEST_TELEGRAM_URL, {}).status_code == 200
        assert client.post(TEST_TELEGRAM_URL, {"telegram_group_id": PRIVATE_CHAT}).status_code == 200
        assert client.post(TEST_TELEGRAM_URL, {"telegram_group_id": "987654321"}).status_code == 400


class TestPace:
    def test_fourth_message_in_a_minute_is_refused_per_user_and_action(self, client, send, tenant):
        tenant.telegram_group_id = GROUP
        tenant.save(update_fields=["telegram_group_id"])

        assert [client.post(TEST_TELEGRAM_URL, {}).status_code for _ in range(4)] == [200, 200, 200, 429]
        blocked = client.post(TEST_TELEGRAM_URL, {})
        assert blocked.status_code == 429
        assert "soniyadan keyin" in blocked.data["error"]["message"]
        assert int(blocked["Retry-After"]) <= 60
        assert send.call_count == 3

        other_owner = OwnerFactory()
        other_tenant = TenantFactory(owner=other_owner, telegram_group_id=GROUP)
        EmployeeFactory(user=other_owner, tenant=other_tenant, is_owner=True)
        other = APIClient()
        other.force_authenticate(user=other_owner)
        assert other.post(TEST_TELEGRAM_URL, {}).status_code == 200

    def test_report_actions_have_their_own_allowance(self, client, send, tenant):
        tenant.telegram_group_id = GROUP
        tenant.save(update_fields=["telegram_group_id"])
        for _ in range(3):
            assert client.post(TEST_TELEGRAM_URL, {}).status_code == 200

        with patch("apps.cashbox.tasks.send_daily_report_for_tenant_task", return_value=True) as daily, patch(
            "apps.inventory.tasks.send_low_stock_report_for_tenant_task", return_value={"success": True, "count": 1}
        ) as low_stock:
            assert [client.post(DAILY_REPORT_URL).status_code for _ in range(4)] == [200, 200, 200, 429]
            assert [client.post(LOW_STOCK_REPORT_URL).status_code for _ in range(4)] == [200, 200, 200, 429]

        assert daily.call_count == low_stock.call_count == 3


class TestSavedSetting:
    def test_private_chat_cannot_be_saved(self, client, tenant):
        response = client.patch(SETTINGS_URL, {"telegram_group_id": PRIVATE_CHAT}, format="json")

        assert response.status_code == 400
        assert "telegram_group_id" in response.data.get("error", {}).get("details", response.data)
        tenant.refresh_from_db()
        assert tenant.telegram_group_id == ""

    @pytest.mark.parametrize("value", [GROUP, "@ilbi_shop", ""])
    def test_group_channel_or_empty_can_be_saved(self, client, tenant, value):
        assert client.patch(SETTINGS_URL, {"telegram_group_id": value}, format="json").status_code == 200
        tenant.refresh_from_db()
        assert tenant.telegram_group_id == value

    def test_destination_saved_before_the_rule_does_not_block_other_settings(self, client, tenant):
        tenant.telegram_group_id = PRIVATE_CHAT
        tenant.save(update_fields=["telegram_group_id"])

        kept = client.patch(
            SETTINGS_URL, {"telegram_group_id": PRIVATE_CHAT, "address": "Yangi manzil"}, format="json"
        )
        changed = client.patch(SETTINGS_URL, {"telegram_group_id": "987654321"}, format="json")

        assert kept.status_code == 200
        assert changed.status_code == 400
        tenant.refresh_from_db()
        assert (tenant.telegram_group_id, tenant.address) == (PRIVATE_CHAT, "Yangi manzil")
