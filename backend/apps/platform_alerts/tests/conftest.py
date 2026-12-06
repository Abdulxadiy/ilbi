from unittest.mock import patch

import pytest

from apps.platform_alerts.recipients import alert_cache
from apps.tg_bot.models import TelegramContact

BOT_TOKEN = "123456789:unit-test-token"
BOT_ID = "123456789"
ADMIN_CHAT = "7770001"
ADMIN_GROUP = "-1009990002"


@pytest.fixture(autouse=True)
def clean_alert_cache():
    client = alert_cache()._cache.get_client(None, write=True)
    for key in client.scan_iter("*platform-alerts*"):
        client.delete(key)
    yield
    for key in client.scan_iter("*platform-alerts*"):
        client.delete(key)


@pytest.fixture
def bot(settings):
    settings.TELEGRAM_BOT_TOKEN = BOT_TOKEN
    settings.FRONTEND_URL = "https://ilbi.example"
    return BOT_ID


@pytest.fixture
def linked_admin(platform_admin, bot):
    TelegramContact.objects.create(phone_number=platform_admin.phone_number, chat_id=ADMIN_CHAT, bot_id=bot)
    return platform_admin


@pytest.fixture
def queued():
    """Every message handed to Celery, as (chat_id, text), without a broker."""
    with patch("apps.platform_alerts.services._queue") as mock:
        yield mock


def messages(mock):
    return [(call.args[0], call.args[1]) for call in mock.call_args_list]
