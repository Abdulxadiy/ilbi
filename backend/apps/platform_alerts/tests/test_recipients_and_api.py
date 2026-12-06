"""Platform messages reach only administrators, where each one chose."""

from unittest.mock import patch

import pytest
from django.db import DatabaseError
from rest_framework.test import APIClient

from apps.core.models import AuditLog
from apps.platform_alerts import kinds
from apps.platform_alerts.models import PlatformAlertSettings
from apps.platform_alerts.recipients import admin_alert_chats
from apps.platform_alerts.services import notify
from apps.tg_bot.recipients import platform_admin_chats
from tests.factories import OwnerFactory

from .conftest import ADMIN_CHAT, ADMIN_GROUP, messages

pytestmark = pytest.mark.django_db

SETTINGS_URL = "/api/v1/platform/alerts/settings/"
TEST_URL = "/api/v1/platform/alerts/test/"


class TestRecipients:
    def test_without_saved_settings_every_kind_goes_to_the_private_chat(self, linked_admin):
        for kind in kinds.KINDS:
            assert admin_alert_chats(kind) == [ADMIN_CHAT]

    def test_group_target_and_a_kind_switched_off(self, linked_admin):
        PlatformAlertSettings.objects.create(
            admin=linked_admin, target="both", group_chat_id=ADMIN_GROUP, errors=False
        )

        assert admin_alert_chats(kinds.ERRORS) == []
        assert admin_alert_chats(kinds.HEALTH) == [ADMIN_CHAT, ADMIN_GROUP]

    def test_no_bot_no_inactive_admin_no_shop_owner(self, linked_admin, settings):
        owner = OwnerFactory()
        from apps.tg_bot.models import TelegramContact

        TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="5550009", bot_id="123456789")
        assert "5550009" not in admin_alert_chats(kinds.HEALTH)

        linked_admin.is_active = False
        linked_admin.save(update_fields=["is_active"])
        assert admin_alert_chats(kinds.HEALTH) == []

        linked_admin.is_active = True
        linked_admin.save(update_fields=["is_active"])
        settings.TELEGRAM_BOT_TOKEN = ""
        assert admin_alert_chats(kinds.HEALTH) == []

    def test_last_known_chats_are_used_when_the_database_is_down(self, linked_admin):
        assert admin_alert_chats(kinds.HEALTH) == [ADMIN_CHAT]

        with patch("apps.platform_alerts.recipients.admin_targets", side_effect=DatabaseError):
            assert admin_alert_chats(kinds.HEALTH) == [ADMIN_CHAT]

    def test_desktop_replica_sends_nothing(self, linked_admin, queued, settings):
        settings.DESKTOP_MODE = True

        assert notify(kinds.HEALTH, "x") == 0
        queued.assert_not_called()

    def test_admin_alert_group_never_receives_shop_reports(self, linked_admin):
        PlatformAlertSettings.objects.create(admin=linked_admin, target="group", group_chat_id=ADMIN_GROUP)

        assert ADMIN_GROUP in platform_admin_chats()


class TestSettingsApi:
    @pytest.fixture
    def client(self, linked_admin):
        api_client = APIClient()
        api_client.force_authenticate(user=linked_admin)
        return api_client

    def payload(self, **changes):
        data = {
            "target": "personal",
            "group_chat_id": "",
            "errors": True,
            "health": True,
            "releases": True,
            "security": True,
            "reviews": True,
            "daily_summary": True,
            "daily_summary_time": "09:00",
        }
        return {**data, **changes}

    def test_defaults_before_anything_is_saved(self, client):
        response = client.get(SETTINGS_URL)

        assert response.status_code == 200
        assert response.data["saved"] is False
        assert response.data["target"] == "personal"
        assert response.data["daily_summary_time"] == "09:00"
        assert all(response.data[key] is True for key in kinds.KINDS)
        assert [row["key"] for row in response.data["kinds"]] == list(kinds.KINDS)
        assert response.data["personal_linked"] is True

    def test_save_is_audited_and_returned(self, client, linked_admin):
        response = client.put(
            SETTINGS_URL,
            self.payload(target="both", group_chat_id=ADMIN_GROUP, errors=False, daily_summary_time="08:30"),
            format="json",
        )

        assert response.status_code == 200, response.data
        assert response.data["saved"] is True
        assert response.data["errors"] is False
        assert response.data["daily_summary_time"] == "08:30"
        row = PlatformAlertSettings.objects.get(admin=linked_admin)
        assert (row.target, row.group_chat_id, row.errors) == ("both", ADMIN_GROUP, False)
        log = AuditLog.objects.get(action="platform_alert_settings")
        assert log.changes["daily_summary_time"] == "08:30"

    @pytest.mark.parametrize(
        ("changes", "field"),
        [
            ({"target": "group", "group_chat_id": ""}, "group_chat_id"),
            ({"group_chat_id": "123456"}, "group_chat_id"),
            ({"daily_summary_time": "25:00"}, "daily_summary_time"),
        ],
    )
    def test_invalid_values_are_refused(self, client, changes, field):
        response = client.put(SETTINGS_URL, self.payload(**changes), format="json")

        assert response.status_code == 400
        assert field in str(response.data)

    def test_only_a_platform_admin_can_see_it(self, tenant, owner):
        api_client = APIClient()
        api_client.force_authenticate(user=owner)

        assert api_client.get(SETTINGS_URL).status_code == 403
        assert api_client.post(TEST_URL).status_code == 403

    def test_test_message_is_queued(self, client):
        with patch("api.v1.accounts.views.platform_alerts.send_platform_alert_test_task.delay") as delay:
            response = client.post(TEST_URL)

        assert response.status_code == 202
        delay.assert_called_once()

    def test_test_message_needs_a_destination(self, platform_admin, bot):
        api_client = APIClient()
        api_client.force_authenticate(user=platform_admin)

        response = api_client.post(TEST_URL)

        assert response.status_code == 400

    def test_test_task_lists_the_chosen_kinds(self, linked_admin):
        from apps.platform_alerts.tasks import send_platform_alert_test_task

        PlatformAlertSettings.objects.create(admin=linked_admin, errors=False)
        with patch("apps.platform_alerts.tasks.send_telegram_message", return_value=True) as send:
            assert send_platform_alert_test_task(linked_admin.pk) is True

        chat_id, text = send.call_args.args[:2]
        assert chat_id == ADMIN_CHAT
        assert "Platforma holati" in text and "Server xatoliklari" not in text


def test_messages_helper_reads_queue(queued, linked_admin):
    notify(kinds.HEALTH, "salom")

    assert messages(queued) == [(ADMIN_CHAT, "salom")]
