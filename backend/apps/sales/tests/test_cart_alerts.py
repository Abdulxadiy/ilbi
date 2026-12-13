"""F-16: a till cart emptied without a sale is recorded once and reported on Telegram."""

import uuid
from decimal import Decimal
from unittest.mock import patch

import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.protocol import allowed
from apps.desktop_sync.snapshots import LABELS
from apps.permissions.models import Permission
from apps.sales.models import AbandonedCart, PosSettings
from apps.sales.services.cart_alert_service import cart_alert_text
from apps.tenants.models import Tenant
from apps.tg_bot.models import TelegramContact
from tests.factories import EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

ALERTS = "/api/v1/sales/cart-alerts/"
SETTINGS = "/api/v1/sales/pos-settings/"


def staff_with(tenant, *codes):
    user = StaffFactory(first_name="Kassir", last_name="Bir")
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(category=category, codename=codename, defaults={"name": codename})
        employee.permissions.add(permission)
    return user


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


def goods(tenant, name="Sut", variant_name="1 l", price="12000.00"):
    return ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category__tenant=tenant, product__name=name,
        name=variant_name, price_recommended=Decimal(price),
    )


def cart(*lines, reason="cleared", key=None):
    return {
        "client_key": str(key or uuid.uuid4()),
        "reason": reason,
        "items": [
            {"product_variant_id": variant.pk, "quantity": quantity, **({"unit_price": price} if price else {})}
            for variant, quantity, price in lines
        ],
    }


@pytest.fixture
def telegram(tenant):
    """Queued Telegram messages, with the on-commit report run at once."""
    from apps.sales.tasks import send_cart_alert_task

    sent = []
    with patch("apps.sales.tasks.send_async_telegram_message_task.delay", side_effect=lambda *a, **k: sent.append((a, k))), \
            patch.object(send_cart_alert_task, "delay", side_effect=send_cart_alert_task):
        yield sent


def test_a_cleared_cart_is_recorded_once_in_the_audit_log(tenant, owner, django_capture_on_commit_callbacks, telegram):
    milk, rice = goods(tenant), goods(tenant, "Guruch", "Standart", "18000.00")
    cashier = staff_with(tenant, "sales.add_sale")
    body = cart((milk, "2", "12000.00"), (rice, "1.5", None))
    client = client_for(cashier, tenant)
    with django_capture_on_commit_callbacks(execute=True):
        first = client.post(ALERTS, body, format="json")
    assert first.status_code == 201, first.data
    assert first.data["created"] is True
    assert first.data["total_uzs"] == "51000.00"
    assert first.data["telegram"] == "none"
    again = client.post(ALERTS, body, format="json")
    assert again.status_code == 200
    assert again.data["created"] is False
    assert again.data["id"] == first.data["id"]

    stored = AbandonedCart.objects.get()
    assert stored.cashier == cashier
    assert stored.items == [
        {"product_variant_id": milk.pk, "name": "Sut (1 l)", "unit": milk.unit, "quantity": "2", "unit_price": "12000.00", "total": "24000.00"},
        {"product_variant_id": rice.pk, "name": "Guruch", "unit": rice.unit, "quantity": "1.5", "unit_price": "18000.00", "total": "27000.00"},
    ]
    log = AuditLog.objects.get(action=AuditAction.CART_CLEARED)
    assert log.actor == cashier
    assert log.changes["total_uzs"] == "51000.00"
    assert "2 ta tovar" in log.description
    # Off by default: nothing goes to Telegram.
    assert telegram == []


def test_the_shop_chooses_where_the_alert_goes(tenant, owner, django_capture_on_commit_callbacks, telegram):
    owner.phone_number = "+998901112233"
    owner.save(update_fields=["phone_number"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="555")
    tenant.telegram_group_id = "-100777"
    tenant.save(update_fields=["telegram_group_id"])
    milk = goods(tenant)
    settings_client = client_for(owner, tenant)
    hints = settings_client.get(SETTINGS)
    assert hints.status_code == 200
    assert hints.data == {
        "cart_alert_target": "none", "max_discount_percent": "10.00", "can_manage": True,
        "owner_telegram_linked": True, "telegram_group_set": True,
        "can_give_discount": True, "discount_limit_percent": None, "promotions_running": 0,
        "can_use_bonus": True, "bonus_rules_running": 0, "bonus_max_spend_percent": "100.00",
        "can_sell_in_usd": True,
    }
    saved = settings_client.patch(SETTINGS, {"cart_alert_target": "both"}, format="json")
    assert saved.status_code == 200, saved.data
    assert saved.data["cart_alert_target"] == "both"
    assert AuditLog.objects.get(action=AuditAction.TENANT_UPDATE, target_model="PosSettings").changes == {
        "cart_alert_target": {"old": "none", "new": "both"}
    }

    cashier = staff_with(tenant, "sales.add_sale")
    with django_capture_on_commit_callbacks(execute=True):
        result = client_for(cashier, tenant).post(ALERTS, cart((milk, "3", "12000"), reason="emptied"), format="json")
    assert result.status_code == 201
    assert result.data["telegram"] == "both"
    assert sorted(args[0] for args, _ in telegram) == ["-100777", "555"]
    text = telegram[0][0][1]
    assert telegram[0][1] == {"parse_mode": "HTML"}
    assert "TO‘LOVSIZ TOZALANGAN SAVAT" in text
    assert "Kassir:</b> Kassir Bir" in text
    assert "Tovarlar birma-bir olib tashlandi" in text
    assert "Sut (1 l) — 3 dona × 12 000 UZS = 36 000 UZS" in text
    assert "Jami:</b> 36 000 UZS" in text

    settings_client.patch(SETTINGS, {"cart_alert_target": "group"}, format="json")
    telegram.clear()
    with django_capture_on_commit_callbacks(execute=True):
        client_for(cashier, tenant).post(ALERTS, cart((milk, "1", None)), format="json")
    assert [args[0] for args, _ in telegram] == ["-100777"]


def test_no_chat_means_no_message(tenant, owner, django_capture_on_commit_callbacks, telegram):
    PosSettings.objects.create(tenant=tenant, cart_alert_target="personal")
    with django_capture_on_commit_callbacks(execute=True):
        result = client_for(owner, tenant).post(ALERTS, cart((goods(tenant), "1", None)), format="json")
    assert result.status_code == 201
    assert telegram == []


def test_a_long_cart_is_shortened_and_names_are_escaped(tenant, owner):
    lines = [(goods(tenant, f"<b>Tovar {index}</b>", "Standart", "1000"), "1", None) for index in range(18)]
    client_for(owner, tenant).post(ALERTS, cart(*lines), format="json")
    text = cart_alert_text(AbandonedCart.objects.select_related("tenant", "cashier").get())
    assert "&lt;b&gt;Tovar 0&lt;/b&gt;" in text
    assert "<b>Tovar 0" not in text
    assert "… va yana 3 ta tovar" in text
    assert "Tovarlar (18)" in text


@pytest.mark.parametrize("problem", ["other_shop", "empty", "twice", "too_many", "zero", "bad_reason", "no_key"])
def test_a_wrong_cart_is_refused(tenant, owner, problem):
    milk = goods(tenant)
    body = cart((milk, "1", None))
    if problem == "other_shop":
        body = cart((goods(TenantFactory()), "1", None))
    elif problem == "empty":
        body["items"] = []
    elif problem == "twice":
        body = cart((milk, "1", None), (milk, "2", None))
    elif problem == "too_many":
        body["items"] = body["items"] * 101
    elif problem == "zero":
        body["items"][0]["quantity"] = "0"
    elif problem == "bad_reason":
        body["reason"] = "sold"
    elif problem == "no_key":
        del body["client_key"]
    assert client_for(owner, tenant).post(ALERTS, body, format="json").status_code == 400
    assert not AbandonedCart.objects.exists()
    assert not AuditLog.objects.filter(action=AuditAction.CART_CLEARED).exists()


def test_only_sellers_report_and_only_settings_managers_change_the_target(tenant):
    milk = goods(tenant)
    viewer = client_for(staff_with(tenant, "catalog.view_product"), tenant)
    assert viewer.post(ALERTS, cart((milk, "1", None)), format="json").status_code == 403
    assert viewer.get(SETTINGS).status_code == 403
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    assert cashier.get(SETTINGS).data["can_manage"] is False
    assert cashier.patch(SETTINGS, {"cart_alert_target": "both"}, format="json").status_code == 403
    manager = client_for(staff_with(tenant, "tenants.manage_settings"), tenant)
    assert manager.patch(SETTINGS, {"cart_alert_target": "group"}, format="json").status_code == 200
    assert manager.patch(SETTINGS, {"cart_alert_target": "everyone"}, format="json").status_code == 400
    assert PosSettings.objects.get(tenant=tenant).cart_alert_target == "group"


def test_the_same_key_in_another_shop_is_another_cart(tenant, owner):
    key = uuid.uuid4()
    other = TenantFactory()
    other_owner = other.owner
    EmployeeFactory(user=other_owner, tenant=other, is_owner=True, is_active=True)
    assert client_for(owner, tenant).post(ALERTS, cart((goods(tenant), "1", None), key=key), format="json").status_code == 201
    assert client_for(other_owner, other).post(ALERTS, cart((goods(other), "1", None), key=key), format="json").status_code == 201
    assert AbandonedCart.objects.count() == 2


def test_till_settings_and_carts_stay_out_of_the_desktop_replica():
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    assert "sales.possettings" not in LABELS
    assert "sales.abandonedcart" not in LABELS
    assert "pos_settings" not in {field.name for field in Tenant._meta.fields}
    for path in ("sales/pos-settings/", "sales/cart-alerts/"):
        assert path.startswith(LIVE_ONLY_PREFIXES)
        for method in ("POST", "PATCH", "PUT", "DELETE"):
            assert not allowed(method, path)
