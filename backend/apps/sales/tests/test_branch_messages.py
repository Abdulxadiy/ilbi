"""Each shop (branch) sends its own messages to its own Telegram group.

The owner asked on 2026-12-18 that every shop's messages go to that shop's own
group. Reports already did; a new sale and a debt warning went only to the
owner's private chat. Now each shop chooses for them too: its group, the owner,
or both (the default). The cleared-cart message was removed the same day.
"""

import uuid
from decimal import Decimal
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES
from apps.desktop_sync.protocol import allowed
from apps.desktop_sync.snapshots import LABELS
from apps.permissions.models import Permission
from apps.sales.models import PosSettings
from apps.sales.services.debt_service import DebtService
from apps.sales.tasks import notify_sale_task
from apps.tenants.models import Tenant
from apps.tg_bot.models import TelegramContact
from tests.factories import CounterpartyFactory, EmployeeFactory, SaleFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

SETTINGS = "/api/v1/sales/pos-settings/"
OWNER_CHAT = "5550002"
FIRST_GROUP = "-1001110001"
SECOND_GROUP = "-1002220002"


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


@pytest.fixture
def branches(tenant, owner):
    """Two shops of one owner, each with its own group; the owner is linked to the bot."""
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id=OWNER_CHAT)
    second = TenantFactory(owner=owner, name="Ikkinchi filial")
    EmployeeFactory(user=owner, tenant=second, is_owner=True, is_active=True)
    Tenant.objects.filter(pk=tenant.pk).update(telegram_group_id=FIRST_GROUP, notify_on_sale=True)
    Tenant.objects.filter(pk=second.pk).update(telegram_group_id=SECOND_GROUP, notify_on_sale=True)
    tenant.refresh_from_db()
    second.refresh_from_db()
    return tenant, second


@pytest.fixture
def queued():
    with patch("apps.sales.tasks.send_async_telegram_message_task.delay") as delay:
        yield delay


def sent_to(mock):
    return [call.args[0] for call in mock.call_args_list]


def choose(tenant, **targets):
    PosSettings.objects.update_or_create(tenant=tenant, defaults=targets)


def warn_about_debt(tenant, django_capture_on_commit_callbacks):
    counterparty = CounterpartyFactory(tenant=tenant, debt_balance_uzs=Decimal("12000000.00"), last_notified_debt_step_uzs=0)
    with django_capture_on_commit_callbacks(execute=True):
        DebtService.check_threshold_and_notify(counterparty)


def test_each_shop_sale_goes_to_its_own_group_and_the_owner(branches, queued):
    first, second = branches
    assert notify_sale_task(SaleFactory(tenant=first, total_amount=Decimal("15000")).id) is True
    assert notify_sale_task(SaleFactory(tenant=second, total_amount=Decimal("9000")).id) is True

    assert sent_to(queued) == [OWNER_CHAT, FIRST_GROUP, OWNER_CHAT, SECOND_GROUP]
    texts = [call.args[1] for call in queued.call_args_list]
    assert first.name in texts[1] and second.name in texts[3]


@pytest.mark.parametrize(("target", "chats"), [("group", [FIRST_GROUP]), ("personal", [OWNER_CHAT]), ("both", [OWNER_CHAT, FIRST_GROUP])])
def test_the_shop_chooses_where_its_sale_message_goes(branches, queued, target, chats):
    first, _ = branches
    choose(first, sale_message_target=target)

    notify_sale_task(SaleFactory(tenant=first, total_amount=Decimal("15000")).id)

    assert sent_to(queued) == chats


def test_the_sale_switch_still_turns_the_message_off(branches, queued):
    first, _ = branches
    Tenant.objects.filter(pk=first.pk).update(notify_on_sale=False)

    assert notify_sale_task(SaleFactory(tenant=first, total_amount=Decimal("15000")).id) is False
    queued.assert_not_called()


def test_a_shop_without_a_group_still_tells_the_owner(branches, queued):
    first, _ = branches
    Tenant.objects.filter(pk=first.pk).update(telegram_group_id="")

    notify_sale_task(SaleFactory(tenant=first, total_amount=Decimal("15000")).id)

    assert sent_to(queued) == [OWNER_CHAT]


def test_debt_warnings_go_to_each_shop_group(branches, queued, django_capture_on_commit_callbacks):
    first, second = branches
    choose(second, debt_message_target="group")

    warn_about_debt(first, django_capture_on_commit_callbacks)
    warn_about_debt(second, django_capture_on_commit_callbacks)

    assert sent_to(queued) == [OWNER_CHAT, FIRST_GROUP, SECOND_GROUP]


def test_debt_switch_off_sends_nothing(branches, queued, django_capture_on_commit_callbacks):
    first, _ = branches
    Tenant.objects.filter(pk=first.pk).update(notify_on_debt=False)
    first.refresh_from_db()

    warn_about_debt(first, django_capture_on_commit_callbacks)

    queued.assert_not_called()


def test_settings_show_and_change_where_messages_go(branches, owner):
    first, second = branches
    client = client_for(owner, first)

    seen = client.get(SETTINGS).data
    assert (seen["sale_message_target"], seen["debt_message_target"]) == ("both", "both")
    assert (seen["notify_on_sale"], seen["notify_on_debt"], seen["telegram_group_set"]) == (True, True, True)
    assert seen["telegram_group_shared_with"] == []
    # Phone apps up to 2.2.4 refuse a reply without it.
    assert seen["cart_alert_target"] == "none"

    saved = client.patch(SETTINGS, {"sale_message_target": "group", "debt_message_target": "personal"}, format="json")
    assert saved.status_code == 200, saved.data
    assert (saved.data["sale_message_target"], saved.data["debt_message_target"]) == ("group", "personal")
    log = AuditLog.objects.get(action=AuditAction.TENANT_UPDATE, target_model="PosSettings", tenant=first)
    assert log.changes == {
        "sale_message_target": {"old": "both", "new": "group"},
        "debt_message_target": {"old": "both", "new": "personal"},
    }
    # The other shop keeps its own choice.
    assert client_for(owner, second).get(SETTINGS).data["sale_message_target"] == "both"
    assert client.patch(SETTINGS, {"sale_message_target": "none"}, format="json").status_code == 400


def test_one_group_for_two_shops_is_pointed_out(branches, owner):
    first, second = branches
    Tenant.objects.filter(pk=second.pk).update(telegram_group_id=f" {FIRST_GROUP} ")

    assert client_for(owner, first).get(SETTINGS).data["telegram_group_shared_with"] == [second.name]
    Tenant.objects.filter(pk=second.pk).update(is_active=False)
    assert client_for(owner, first).get(SETTINGS).data["telegram_group_shared_with"] == []


def test_only_settings_managers_see_other_shops_or_change_targets(branches):
    first, _ = branches
    Tenant.objects.filter(pk=first.pk).update(telegram_group_id=SECOND_GROUP)
    cashier = client_for(staff_with(first, "sales.add_sale"), first)
    seen = cashier.get(SETTINGS).data
    assert (seen["can_manage"], seen["telegram_group_shared_with"]) == (False, [])
    assert cashier.patch(SETTINGS, {"sale_message_target": "group"}, format="json").status_code == 403
    manager = client_for(staff_with(first, "tenants.manage_settings"), first)
    assert manager.get(SETTINGS).data["telegram_group_shared_with"] == ["Ikkinchi filial"]
    assert manager.patch(SETTINGS, {"debt_message_target": "group"}, format="json").status_code == 200


def test_an_old_phone_asking_for_the_cart_message_is_told_it_is_gone(branches, owner):
    first, _ = branches
    response = client_for(owner, first).patch(SETTINGS, {"cart_alert_target": "both"}, format="json")

    assert response.status_code == 400
    assert "olib tashlandi" in str(response.data["cart_alert_target"])


def test_the_cleared_cart_report_is_gone(branches, owner):
    first, _ = branches
    body = {"client_key": str(uuid.uuid4()), "reason": "cleared", "items": [{"product_variant_id": 1, "quantity": "1"}]}

    # Old tills drop a report the server refuses for good (404), so nothing piles up.
    assert client_for(owner, first).post("/api/v1/sales/cart-alerts/", body, format="json").status_code == 404
    assert not any(prefix.startswith("sales/cart-alerts") for prefix in LIVE_ONLY_PREFIXES)


def test_till_settings_stay_out_of_the_desktop_replica():
    assert "sales.possettings" not in LABELS
    assert "pos_settings" not in {field.name for field in Tenant._meta.fields}
    assert "sales/pos-settings/".startswith(LIVE_ONLY_PREFIXES)
    for method in ("POST", "PATCH", "PUT", "DELETE"):
        assert not allowed(method, "sales/pos-settings/")
