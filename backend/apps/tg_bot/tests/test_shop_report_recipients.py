"""A shop's Telegram reports never reach the platform administrator.

The owner asked on 2026-12-06 that the admin's Telegram stop getting shop
messages such as low stock and the daily report. Every shop sender goes
through ``apps.tg_bot.recipients.shop_report_chats``, which drops any chat
that belongs to a platform admin, even one saved as the shop's group ID
before audit SEC-03 began to refuse private chats there.
"""

from decimal import Decimal
from unittest.mock import patch

import pytest
from django.core.cache import cache
from rest_framework.test import APIClient

from apps.cashbox.services.cashbox_service import CashboxService
from apps.cashbox.tasks import send_daily_report_for_tenant_task
from apps.inventory.tasks import send_low_stock_report_for_tenant_task
from apps.sales.services.debt_service import DebtService
from apps.sales.tasks import notify_sale_task
from apps.support.models import SupportTelegramSettings
from apps.tg_bot.models import TelegramContact
from apps.tg_bot.recipients import owner_chat, platform_admin_chats, shop_report_chats
from tests.factories import CounterpartyFactory, OwnerFactory, PlatformAdminFactory, SaleFactory, low_stock_goods

pytestmark = pytest.mark.django_db

OWNER_CHAT = "5550001"
ADMIN_CHAT = "7770001"
ADMIN_GROUP = "-1009990001"
SHOP_GROUP = "-1001230001"
TEST_TELEGRAM_URL = "/api/v1/tenants/current/test-telegram/"
SETTINGS_URL = "/api/v1/tenants/current/"


@pytest.fixture(autouse=True)
def fresh_throttle_history():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def linked(tenant, owner, platform_admin):
    """The owner and the admin both linked to the bot; the admin also has a support group."""
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id=OWNER_CHAT)
    TelegramContact.objects.create(phone_number=platform_admin.phone_number, chat_id=ADMIN_CHAT)
    SupportTelegramSettings.objects.create(
        admin=platform_admin, enabled=True, target="both", group_chat_id=ADMIN_GROUP
    )
    return tenant


def legacy_group(tenant, value):
    """A group field saved before SEC-03, written past the serializer like old data."""
    type(tenant).objects.filter(pk=tenant.pk).update(telegram_group_id=value)
    tenant.refresh_from_db()
    return tenant


def sent_to(mock):
    return [call.args[0] for call in mock.call_args_list]


class TestRecipientRule:
    def test_admin_chats_are_the_personal_chat_and_the_admin_groups(self, linked):
        assert platform_admin_chats() == {ADMIN_CHAT, ADMIN_GROUP}

    def test_an_inactive_admin_still_counts(self, linked, platform_admin):
        platform_admin.is_active = False
        platform_admin.save(update_fields=["is_active"])

        assert ADMIN_CHAT in platform_admin_chats()

    def test_owner_and_shop_group_receive_shop_reports(self, linked):
        legacy_group(linked, SHOP_GROUP)

        assert shop_report_chats(linked, "both") == [OWNER_CHAT, SHOP_GROUP]
        assert shop_report_chats(linked, "personal") == [OWNER_CHAT]
        assert shop_report_chats(linked, "group") == [SHOP_GROUP]
        assert shop_report_chats(linked, "none") == []

    @pytest.mark.parametrize("value", [ADMIN_CHAT, f" {ADMIN_CHAT} ", ADMIN_GROUP])
    def test_admin_chat_saved_as_the_shop_group_is_dropped(self, linked, value):
        legacy_group(linked, value)

        assert shop_report_chats(linked, "both") == [OWNER_CHAT]
        assert shop_report_chats(linked, "group") == []

    def test_a_shop_owned_by_an_admin_has_no_owner_chat(self, linked, platform_admin):
        type(linked).objects.filter(pk=linked.pk).update(owner=platform_admin)
        linked.refresh_from_db()

        assert owner_chat(linked) == ""
        assert shop_report_chats(linked, "personal") == []

    def test_an_unsaved_group_replaces_the_saved_one(self, linked):
        legacy_group(linked, SHOP_GROUP)

        assert shop_report_chats(linked, "group", group_id="-1004440001") == ["-1004440001"]
        assert shop_report_chats(linked, "group", group_id=ADMIN_GROUP) == []


class TestEveryShopSender:
    """Each sender, with the admin's own chat saved as the shop group: only the owner is messaged."""

    @patch("apps.cashbox.tasks.send_async_telegram_message_task.delay")
    def test_daily_report(self, delay, linked):
        legacy_group(linked, ADMIN_CHAT)

        assert send_daily_report_for_tenant_task(linked.id) is True
        assert sent_to(delay) == [OWNER_CHAT]

    @patch("apps.cashbox.tasks.send_async_telegram_message_task.delay")
    def test_daily_report_with_only_the_admin_group_sends_nothing(self, delay, linked):
        legacy_group(linked, ADMIN_GROUP)
        type(linked).objects.filter(pk=linked.pk).update(daily_report_target="group")

        assert send_daily_report_for_tenant_task(linked.id) is False
        delay.assert_not_called()

    @patch("apps.inventory.tasks.send_async_telegram_message_task.delay")
    def test_low_stock_report(self, delay, linked):
        legacy_group(linked, ADMIN_CHAT)
        low_stock_goods(linked)

        result = send_low_stock_report_for_tenant_task(linked.id)

        assert result["telegram_destinations"] == 1
        assert sent_to(delay) == [OWNER_CHAT]

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_z_report_on_shift_close(self, delay, linked, owner, django_capture_on_commit_callbacks):
        legacy_group(linked, ADMIN_CHAT)

        with django_capture_on_commit_callbacks(execute=True):
            CashboxService.close_shift(
                tenant=linked, user=owner, actual_cash_uzs=Decimal("0"), actual_cash_usd=Decimal("0")
            )

        assert sent_to(delay) == [OWNER_CHAT]

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_debt_warning(self, delay, linked, django_capture_on_commit_callbacks):
        counterparty = CounterpartyFactory(
            tenant=linked, debt_balance_uzs=Decimal("12000000.00"), last_notified_debt_step_uzs=0
        )

        with django_capture_on_commit_callbacks(execute=True):
            DebtService.check_threshold_and_notify(counterparty)

        assert sent_to(delay) == [OWNER_CHAT]

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_debt_warning_of_a_shop_owned_by_an_admin_is_not_sent(
        self, delay, linked, platform_admin, django_capture_on_commit_callbacks
    ):
        type(linked).objects.filter(pk=linked.pk).update(owner=platform_admin)
        linked.refresh_from_db()
        counterparty = CounterpartyFactory(
            tenant=linked, debt_balance_uzs=Decimal("12000000.00"), last_notified_debt_step_uzs=0
        )

        with django_capture_on_commit_callbacks(execute=True):
            DebtService.check_threshold_and_notify(counterparty)

        delay.assert_not_called()

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_new_sale(self, delay, linked):
        type(linked).objects.filter(pk=linked.pk).update(notify_on_sale=True)
        sale = SaleFactory(tenant=linked, total_amount=Decimal("15000.00"))

        assert notify_sale_task(sale.id) is True
        assert sent_to(delay) == [OWNER_CHAT]

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_new_sale_of_a_shop_owned_by_an_admin_is_not_sent(self, delay, linked, platform_admin):
        type(linked).objects.filter(pk=linked.pk).update(notify_on_sale=True, owner=platform_admin)
        sale = SaleFactory(tenant=linked, total_amount=Decimal("15000.00"))

        assert notify_sale_task(sale.id) is False
        delay.assert_not_called()

    @patch("apps.sales.tasks.send_async_telegram_message_task.delay")
    def test_new_sale_with_the_admin_chat_as_the_shop_group(self, delay, linked):
        legacy_group(linked, ADMIN_CHAT)
        type(linked).objects.filter(pk=linked.pk).update(notify_on_sale=True)
        sale = SaleFactory(tenant=linked, total_amount=Decimal("15000.00"))

        assert notify_sale_task(sale.id) is True
        assert sent_to(delay) == [OWNER_CHAT]


class TestSettingsScreen:
    @pytest.fixture
    def client(self, owner):
        api_client = APIClient()
        api_client.force_authenticate(user=owner)
        return api_client

    @pytest.fixture
    def send(self):
        with patch("apps.tg_bot.services.send_telegram_message", return_value=True) as mock:
            yield mock

    def test_test_message_refuses_an_admin_group_typed_in(self, client, send, linked):
        response = client.post(TEST_TELEGRAM_URL, {"telegram_group_id": ADMIN_GROUP})

        assert response.status_code == 400
        assert "platforma administratoriga tegishli" in response.data["detail"]
        send.assert_not_called()

    def test_test_message_refuses_a_saved_admin_chat(self, client, send, linked):
        legacy_group(linked, ADMIN_CHAT)

        response = client.post(TEST_TELEGRAM_URL, {})

        assert response.status_code == 400
        assert "platforma administratoriga tegishli" in response.data["detail"]
        send.assert_not_called()

    def test_test_message_still_reaches_the_owner_and_the_shop_group(self, client, send, linked):
        response = client.post(TEST_TELEGRAM_URL, {"telegram_group_id": SHOP_GROUP})

        assert response.status_code == 200
        assert sorted(sent_to(send)) == sorted([OWNER_CHAT, SHOP_GROUP])

    def test_admin_group_cannot_be_saved_as_the_shop_group(self, client, linked):
        response = client.patch(SETTINGS_URL, {"telegram_group_id": ADMIN_GROUP}, format="json")

        assert response.status_code == 400
        linked.refresh_from_db()
        assert linked.telegram_group_id != ADMIN_GROUP

    def test_a_saved_admin_chat_does_not_block_other_settings(self, client, linked):
        legacy_group(linked, ADMIN_CHAT)

        response = client.patch(
            SETTINGS_URL, {"telegram_group_id": ADMIN_CHAT, "notify_on_sale": True}, format="json"
        )

        assert response.status_code == 200, response.data
        linked.refresh_from_db()
        assert linked.notify_on_sale is True

    def test_another_owner_is_unaffected(self, linked):
        other = OwnerFactory()
        TelegramContact.objects.create(phone_number=other.phone_number, chat_id="5550002")
        admin_two = PlatformAdminFactory()

        assert "5550002" not in platform_admin_chats()
        assert admin_two.phone_number not in TelegramContact.objects.values_list("phone_number", flat=True)
