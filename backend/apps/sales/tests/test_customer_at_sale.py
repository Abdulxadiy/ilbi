"""A customer saved into the base while selling (2026-12-22): name, surname and two optional
numbers, for any kind of payment. Also what optional numbers change on the customers page."""

from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.core import signing
from django.utils import timezone

from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.models import SyncDevice, SyncObjectMap
from apps.desktop_sync.protocol import LOCAL_ID_START
from apps.inventory.services import StockService
from apps.sales.models import Counterparty, Sale
from apps.sales.services import CounterpartyService
from apps.sales.services.counterparty_queries import filtered_counterparties, match_by_phone
from tests.factories import CounterpartyFactory, ProductVariantFactory, TenantFactory

from .test_counterparty_manage import CUSTOMERS, client_for, delete_url, detail_url, staff_with

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"


@pytest.fixture
def api(owner, tenant):
    return client_for(owner, tenant)


@pytest.fixture
def goods(owner, tenant):
    variant = ProductVariantFactory(product__category__tenant=tenant, price_recommended=Decimal("1000.00"))
    StockService.intake(
        tenant=tenant, product_variant=variant, quantity=Decimal("100"), cost_price=Decimal("500"), created_by=owner,
    )
    return variant


def cart(goods, customer=None, **extra):
    return {
        "payment_type": "cash",
        "items": [{"product_variant_id": goods.pk, "quantity": 1}],
        **({"new_customer": customer} if customer is not None else {}),
        **extra,
    }


def sell(api, goods, customer=None, **extra):
    return api.post(SALES, cart(goods, customer, **extra), format="json")


# --- saving at the till --------------------------------------------------------------


@pytest.mark.parametrize("payment_type", ["cash", "card", "debt"])
def test_the_till_saves_the_customer_with_the_receipt(api, tenant, goods, payment_type):
    response = sell(
        api, goods,
        {"first_name": " Ali ", "last_name": "Valiyev", "phone_number": "+998 90 123 45 67", "phone_number_2": "931112233"},
        payment_type=payment_type,
    )
    assert response.status_code == 201, response.data
    customer = Counterparty.objects.get(tenant=tenant)
    assert (customer.name, customer.phone_number, customer.phone_number_2) == (
        "Ali Valiyev", "+998901234567", "+998931112233",
    )
    assert response.data[0]["counterparty"] == customer.pk
    assert response.data[0]["counterparty_name"] == "Ali Valiyev"
    assert customer.debt_balance_uzs == (Decimal("1000.00") if payment_type == "debt" else 0)


def test_only_the_first_name_is_a_must(api, tenant, goods):
    # "+998" is what an empty phone field sends.
    for customer in ({"first_name": "Ali"}, {"first_name": "Ali", "phone_number": "+998", "phone_number_2": ""}):
        response = sell(api, goods, customer)
        assert response.status_code == 201, response.data
        assert response.data[0]["counterparty_name"] == "Ali"
        assert not response.data[0]["counterparty_phone"]
    # Two people may share a name; without a number nothing says they are one.
    assert Counterparty.objects.filter(tenant=tenant, name="Ali", phone_number="").count() == 2

    for bad in ({"first_name": " "}, {"last_name": "Valiyev"}, {"first_name": "Ali", "phone_number": "90123"}):
        assert sell(api, goods, bad).status_code == 400
    assert Sale.objects.filter(tenant=tenant).count() == 2


def test_a_second_number_alone_becomes_the_main_one(api, tenant, goods):
    assert sell(api, goods, {"first_name": "Ali", "phone_number_2": "901234567"}).status_code == 201
    customer = Counterparty.objects.get(tenant=tenant)
    assert (customer.phone_number, customer.phone_number_2) == ("+998901234567", "")


def test_a_sale_without_a_customer_stays_as_it_was(api, tenant, goods):
    response = sell(api, goods)
    assert response.status_code == 201 and response.data[0]["counterparty"] is None
    assert sell(api, goods, None, new_customer=None).status_code == 201
    assert not Counterparty.objects.exists()


def test_whoever_may_sell_may_save_a_customer(tenant, goods):
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    assert sell(cashier, goods, {"first_name": "Ali", "phone_number": "901234567"}).status_code == 201
    # The customers page keeps its own right.
    assert cashier.post(CUSTOMERS, {"name": "Vali"}, format="json").status_code == 403


def test_choose_from_the_list_or_type_a_new_one_not_both(api, tenant, goods):
    chosen = CounterpartyFactory(tenant=tenant)
    response = sell(api, goods, {"first_name": "Ali"}, counterparty_id=chosen.pk)
    assert response.status_code == 400 and "new_customer" in response.data


def test_a_refused_sale_saves_no_customer(api, tenant, goods):
    refused = cart(goods, {"first_name": "Ali", "phone_number": "901234567"})
    refused["items"][0]["quantity"] = 1000
    assert api.post(SALES, refused, format="json").status_code == 400
    assert not Counterparty.objects.exists()


def test_a_repeated_request_saves_the_customer_once(api, tenant, goods):
    key = str(uuid4())
    first = sell(api, goods, {"first_name": "Ali"}, idempotency_key=key)
    again = sell(api, goods, {"first_name": "Ali"}, idempotency_key=key)
    assert first.data[0]["id"] == again.data[0]["id"]
    assert Counterparty.objects.filter(tenant=tenant).count() == 1
    assert sell(api, goods, {"first_name": "Vali"}, idempotency_key=key).status_code == 400


# --- a number the base already knows -------------------------------------------------


@pytest.mark.parametrize("field", ["phone_number", "phone_number_2"])
def test_a_known_number_means_the_known_customer(api, tenant, goods, field):
    known = CounterpartyFactory(tenant=tenant, name="Ali Valiyev", **{"phone_number": "", field: "+998 90 123 45 67"})
    CounterpartyFactory(tenant=TenantFactory(), phone_number="+998901234567")
    response = sell(api, goods, {"first_name": "Alijon", "phone_number": "901234567"})
    assert response.status_code == 201, response.data
    assert response.data[0]["counterparty"] == known.pk and response.data[0]["counterparty_name"] == "Ali Valiyev"
    assert Counterparty.objects.filter(tenant=tenant).count() == 1


def test_an_archived_customer_comes_back_with_a_new_purchase(api, tenant, goods):
    known = CounterpartyFactory(tenant=tenant, phone_number="+998901234567", is_active=False)
    assert sell(api, goods, {"first_name": "Ali", "phone_number": "901234567"}).status_code == 201
    known.refresh_from_db()
    assert known.is_active
    assert AuditLog.objects.filter(action=AuditAction.COUNTERPARTY_RESTORE, target_id=str(known.pk)).exists()


def test_credit_and_partner_shops_need_the_customer_chosen_knowingly(api, tenant, goods):
    known = CounterpartyFactory(tenant=tenant, name="Ali", phone_number="+998901234567")
    typed = {"first_name": "Vali", "phone_number": "901234567"}
    response = sell(api, goods, typed, payment_type="debt")
    assert response.status_code == 400 and "«Ali»" in response.data["detail"]
    known.target_tenant = TenantFactory()
    known.save()
    assert sell(api, goods, typed).status_code == 400
    known.refresh_from_db()
    assert known.debt_balance_uzs == 0 and not Sale.objects.exists()


def test_an_erased_customers_row_never_matches_a_number(tenant):
    CounterpartyFactory(tenant=tenant, phone_number="ochirilgan-901234567", is_active=False)
    assert not match_by_phone(Counterparty.objects.all(), "901234567").exists()


# --- optional numbers on the customers page ------------------------------------------


def test_customers_page_takes_no_number_or_two(api, tenant):
    assert api.post(CUSTOMERS, {"name": "Raqamsiz"}, format="json").status_code == 201
    assert api.post(CUSTOMERS, {"name": "Raqamsiz 2", "phone_number": ""}, format="json").status_code == 201
    created = api.post(
        CUSTOMERS, {"name": "Ali", "phone_number": "+998901234567", "phone_number_2": "+998931112233"}, format="json",
    )
    assert created.status_code == 201 and created.data["phone_number_2"] == "+998931112233"
    customer = Counterparty.objects.get(pk=created.data["id"])

    # The same number spaced another way is still taken; a second number may repeat.
    again = api.post(CUSTOMERS, {"name": "Vali", "phone_number": "+998 90 123 45 67"}, format="json")
    assert again.status_code == 400 and "allaqachon mavjud" in again.data["detail"]
    shared = api.post(CUSTOMERS, {"name": "Guli", "phone_number": "905556677", "phone_number_2": "+998931112233"}, format="json")
    assert shared.status_code == 201

    # Without the first number the second one takes its place; both may be cleared.
    edited = api.patch(detail_url(customer), {"phone_number": ""}, format="json")
    assert edited.status_code == 200, edited.data
    assert (edited.data["phone_number"], edited.data["phone_number_2"]) == ("+998931112233", "")
    edited = api.patch(detail_url(customer), {"phone_number": ""}, format="json")
    assert edited.data["phone_number"] == ""
    # An older app that does not know the second number leaves it alone.
    customer = CounterpartyFactory(tenant=tenant, phone_number="+998977770000", phone_number_2="+998977770001")
    assert api.patch(detail_url(customer), {"phone_number": "+998977770002"}, format="json").data["phone_number_2"] == "+998977770001"


def test_a_customer_is_found_by_either_number_however_it_was_typed(tenant):
    customer = CounterpartyFactory(
        tenant=tenant, name="Ali", phone_number="+998 90 123 45 67", phone_number_2="+998931112233",
    )
    CounterpartyFactory(tenant=tenant, name="Vali 7", phone_number="+998907654321")
    for search in ("901234567", "+998 90 123-45", "93 111 22", "ali", "45 67"):
        assert customer in filtered_counterparties(tenant, {"search": search}), search
    assert list(filtered_counterparties(tenant, {"search": "Vali 7"}).values_list("name", flat=True)) == ["Vali 7"]


def test_deleting_for_good_forgets_both_numbers(api, tenant):
    customer = CounterpartyFactory(tenant=tenant, phone_number="+998901234567", phone_number_2="+998931112233")
    Sale.objects.create(tenant=tenant, counterparty=customer, sold_by=tenant.owner, receipt_number="X-1")
    assert api.post(delete_url(customer)).status_code == 200
    customer.refresh_from_db()
    assert customer.phone_number_2 == "" and customer.phone_number.startswith("ochirilgan-")


def test_messages_name_a_customer_without_empty_brackets(tenant):
    assert str(CounterpartyService.create(tenant=tenant, name="Ali")) == "Ali"
    two = CounterpartyService.create(tenant=tenant, name="Vali", phone_number="901234567", phone_number_2="931112233")
    assert str(two) == "Vali (901234567, 931112233)"


# --- the offline desktop till --------------------------------------------------------


@pytest.fixture
def device(owner, tenant):
    return SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )


def replay(owner, device, goods, *, saved_customer, **extra):
    """The queued sale of a till that had no internet; the till says which rows it created."""
    customer = {"model": "sales.counterparty", "id": LOCAL_ID_START, "fields": {}}
    sale = {
        "model": "sales.sale", "id": LOCAL_ID_START + 1,
        "fields": {"receipt_number": f"O{device.pk.hex[:6]}-20261222-0001", "public_token": "t" * 43},
    }
    ticket = signing.dumps(
        {"device_id": str(device.pk), "user_id": owner.pk, "token_version": owner.token_version},
        salt="ilbi-offline-actor", compress=True,
    )
    return apply_operation(owner, device.pk, {
        "id": str(uuid4()), "path": "sales/", "method": "POST",
        "body": cart(goods, {"first_name": "Ali", "phone_number": "901234567"}, **extra),
        "created": [customer, sale] if saved_customer else [sale],
        "dependencies": [], "actor_ticket": ticket, "occurred_at": timezone.now().isoformat(),
    })


def test_offline_sale_brings_its_new_customer_to_the_cloud(owner, tenant, device, goods):
    replay(owner, device, goods, saved_customer=True)
    customer = Counterparty.objects.get(tenant=tenant)
    assert customer.phone_number == "+998901234567" and Sale.objects.get().counterparty == customer
    assert SyncObjectMap.objects.get(local_id=LOCAL_ID_START).remote_id == customer.pk


@pytest.mark.parametrize("payment_type", ["cash", "debt"])
def test_offline_sale_is_kept_when_the_number_was_taken_meanwhile(owner, tenant, device, goods, payment_type):
    known = CounterpartyFactory(tenant=tenant, name="Vali", phone_number="+998901234567")
    replay(owner, device, goods, saved_customer=True, payment_type=payment_type)
    customer = Counterparty.objects.exclude(pk=known.pk).get()
    assert customer.name == "Ali" and customer.phone_number == ""
    assert "+998901234567" in customer.note and "«Vali»" in customer.note
    assert Sale.objects.get().counterparty == customer
    known.refresh_from_db()
    assert known.debt_balance_uzs == 0


def test_offline_sale_to_a_known_customer_stays_with_them(owner, tenant, device, goods):
    known = CounterpartyFactory(tenant=tenant, name="Vali", phone_number="+998901234567")
    replay(owner, device, goods, saved_customer=False)
    assert Sale.objects.get().counterparty == known and Counterparty.objects.count() == 1


def test_a_number_change_locks_the_shop_before_the_customer(tenant):
    """A sale and a debt payment lock the shop first: the other order could deadlock with them."""
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    from apps.sales.services import CounterpartyService

    customer = CounterpartyFactory(tenant=tenant, phone_number="+998901112233")
    with CaptureQueriesContext(connection) as queries:
        CounterpartyService.update(customer, phone_number="+998904445566")
    locks = [query["sql"] for query in queries if "FOR UPDATE" in query["sql"]]
    assert "tenants_tenant" in locks[0]
    assert "sales_counterparty" in locks[1]
