"""F-30: a customer's credit (nasiya) limit, checked at the till."""

from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.protocol import allowed, replaying
from apps.desktop_sync.snapshots import LABELS
from apps.inventory.models import Stock
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from apps.sales.models import Counterparty, CounterpartyDebtLimit, Sale
from apps.sales.services import SaleService
from apps.sales.services.debt_limit_service import DebtLimitError, DebtLimitService
from tests.factories import CounterpartyFactory, EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"
CUSTOMERS = "/api/v1/sales/counterparties/"


def limit_url(counterparty):
    return f"/api/v1/sales/debt-limits/{counterparty.pk}/"


def staff_with(tenant, *codes):
    user = StaffFactory()
    employee = EmployeeFactory(user=user, tenant=tenant, is_active=True)
    for code in codes:
        category, codename = code.split(".")
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


def client_for(user, tenant):
    client = APIClient()
    client.force_authenticate(user)
    client.credentials(HTTP_X_TENANT_ID=str(tenant.pk))
    return client


@pytest.fixture
def variant(tenant, owner):
    item = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category__tenant=tenant,
        price_recommended=Decimal("10000.00"), price_min=Decimal("9000.00"),
    )
    StockService.intake(
        tenant=tenant, product_variant=item, quantity=Decimal("100"), cost_price=Decimal("5000"), created_by=owner
    )
    return item


@pytest.fixture
def customer(tenant):
    return CounterpartyFactory(tenant=tenant, name="Aziz aka", debt_balance_uzs=Decimal("60000.00"))


def credit_sale(variant, customer, quantity, **extra):
    return {
        "items": [{"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": "10000.00"}],
        "payment_type": "debt",
        "counterparty_id": customer.pk,
        **extra,
    }


def set_limit(customer, amount, actor):
    return DebtLimitService.set_limit(customer, Decimal(amount), actor=actor)


def stock_of(variant):
    return Stock.objects.get(product_variant=variant).quantity


def test_no_limit_row_means_credit_as_before(tenant, owner, variant, customer):
    client = client_for(owner, tenant)
    result = client.post(SALES, credit_sale(variant, customer, 50), format="json")
    assert result.status_code == 201, result.data
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("560000.00")


def test_sale_within_limit_passes_and_past_limit_is_refused_without_changes(tenant, owner, variant, customer):
    set_limit(customer, "100000", owner)
    client = client_for(owner, tenant)
    # 60 000 + 40 000 = exactly the limit.
    assert client.post(SALES, credit_sale(variant, customer, 4), format="json").status_code == 201
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("100000.00")
    sales_before, stock_before = Sale.objects.count(), stock_of(variant)

    refused = client.post(SALES, credit_sale(variant, customer, 1), format="json")

    assert refused.status_code == 400
    assert refused.data["code"] == "debt_limit_exceeded"
    assert refused.data["debt_limit"] == {
        "limit_uzs": "100000.00",
        "debt_uzs": "100000.00",
        "available_uzs": "0.00",
        "sale_uzs": "10000.00",
        "debt_after_uzs": "110000.00",
        "can_override": True,
    }
    assert "Aziz aka uchun nasiya limiti 100\u00a0000 UZS" in refused.data["detail"]
    assert "tasdiqlang" in refused.data["detail"]
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("100000.00")
    assert Sale.objects.count() == sales_before
    assert stock_of(variant) == stock_before
    assert not AuditLog.objects.filter(action=AuditAction.DEBT_LIMIT_OVERRIDE).exists()


def test_refusal_says_how_much_credit_is_left(tenant, owner, variant, customer):
    set_limit(customer, "80000", owner)
    refused = client_for(owner, tenant).post(SALES, credit_sale(variant, customer, 3), format="json")
    assert refused.status_code == 400
    assert refused.data["debt_limit"]["available_uzs"] == "20000.00"
    assert "yana 20\u00a0000 UZS nasiya berish mumkin" in refused.data["detail"]


def test_owner_confirms_past_the_limit_and_it_is_logged(tenant, owner, variant, customer):
    set_limit(customer, "100000", owner)
    result = client_for(owner, tenant).post(
        SALES, credit_sale(variant, customer, 5, allow_over_limit=True), format="json"
    )
    assert result.status_code == 201, result.data
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("110000.00")
    log = AuditLog.objects.get(action=AuditAction.DEBT_LIMIT_OVERRIDE)
    assert log.actor == owner
    assert log.target_id == str(customer.pk)
    assert log.changes["limit_uzs"] == "100000.00"
    assert log.changes["debt_after_uzs"] == "110000.00"


def test_cashier_without_the_permission_cannot_confirm(tenant, variant, customer, owner):
    set_limit(customer, "100000", owner)
    cashier = staff_with(tenant, "sales.add_sale")
    refused = client_for(cashier, tenant).post(
        SALES, credit_sale(variant, customer, 5, allow_over_limit=True), format="json"
    )
    assert refused.status_code == 400
    assert refused.data["debt_limit"]["can_override"] is False
    assert "ruxsati bor xodim tasdiqlashi kerak" in refused.data["detail"]
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("60000.00")


def test_senior_cashier_with_the_permission_can_confirm(tenant, variant, customer, owner):
    set_limit(customer, "100000", owner)
    senior = staff_with(tenant, "sales.add_sale", "sales.manage_debt_limit")
    client = client_for(senior, tenant)
    # Without the confirmation flag even an allowed user is warned first.
    first = client.post(SALES, credit_sale(variant, customer, 5), format="json")
    assert first.status_code == 400
    assert first.data["debt_limit"]["can_override"] is True
    confirmed = client.post(SALES, credit_sale(variant, customer, 5, allow_over_limit=True), format="json")
    assert confirmed.status_code == 201, confirmed.data
    assert AuditLog.objects.get(action=AuditAction.DEBT_LIMIT_OVERRIDE).actor == senior


def test_zero_limit_means_no_credit_but_cash_and_card_still_sell(tenant, owner, variant):
    customer = CounterpartyFactory(tenant=tenant, debt_balance_uzs=Decimal("0"))
    set_limit(customer, "0", owner)
    client = client_for(owner, tenant)
    assert client.post(SALES, credit_sale(variant, customer, 1), format="json").status_code == 400
    for payment_type in ("cash", "card"):
        payload = credit_sale(variant, customer, 1, payment_type=payment_type)
        assert client.post(SALES, payload, format="json").status_code == 201


def test_prepaid_customer_can_take_goods_up_to_the_prepayment_on_a_zero_limit(tenant, owner, variant):
    # A negative balance is money the customer left with the shop.
    customer = CounterpartyFactory(tenant=tenant, debt_balance_uzs=Decimal("-30000"))
    set_limit(customer, "0", owner)
    client = client_for(owner, tenant)
    assert client.post(SALES, credit_sale(variant, customer, 3), format="json").status_code == 201
    assert client.post(SALES, credit_sale(variant, customer, 1), format="json").status_code == 400


def test_debt_already_over_a_lowered_limit_blocks_more_credit(tenant, owner, variant, customer):
    set_limit(customer, "50000", owner)
    refused = client_for(owner, tenant).post(SALES, credit_sale(variant, customer, 1), format="json")
    assert refused.status_code == 400
    assert refused.data["debt_limit"]["available_uzs"] == "0.00"
    assert "yana" not in refused.data["detail"]


def test_confirmation_is_not_part_of_the_idempotent_cart(tenant, owner, variant, customer):
    set_limit(customer, "100000", owner)
    client = client_for(owner, tenant)
    confirmed = client.post(
        SALES, credit_sale(variant, customer, 5, allow_over_limit=True, idempotency_key="limit-1"), format="json"
    )
    assert confirmed.status_code == 201
    # A lost answer is sent again; the same sale comes back, no second check, no second sale.
    again = client.post(SALES, credit_sale(variant, customer, 5, idempotency_key="limit-1"), format="json")
    assert again.status_code == 201
    assert again.data == confirmed.data
    assert Sale.objects.filter(idempotency_key="limit-1").count() == 1


def test_desktop_replay_records_the_sale_that_already_happened(tenant, owner, variant, customer):
    # The desktop register has no limits; the cloud must not refuse its queued sale later.
    set_limit(customer, "0", owner)
    token = replaying.set(True)
    try:
        sales = SaleService.create_sale(
            tenant=tenant, user=owner, payment_type="debt", counterparty=customer,
            items_data=[{"product_variant_id": variant.pk, "quantity": Decimal("2"), "unit_price": Decimal("10000")}],
        )
    finally:
        replaying.reset(token)
    assert len(sales) == 1
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("80000.00")
    assert not AuditLog.objects.filter(action=AuditAction.DEBT_LIMIT_OVERRIDE).exists()


def test_service_error_carries_the_figures(tenant, owner, variant, customer):
    set_limit(customer, "70000", owner)
    with pytest.raises(DebtLimitError) as caught:
        SaleService.create_sale(
            tenant=tenant, user=owner, payment_type="debt", counterparty=customer,
            items_data=[{"product_variant_id": variant.pk, "quantity": Decimal("2"), "unit_price": Decimal("10000")}],
        )
    assert caught.value.data["debt_after_uzs"] == "80000.00"


# The limit card ------------------------------------------------------------------


def test_owner_sets_changes_and_removes_a_limit_with_audit(tenant, owner, customer):
    client = client_for(owner, tenant)
    empty = client.get(limit_url(customer))
    assert empty.status_code == 200
    assert empty.data["limit_uzs"] is None
    assert empty.data["available_uzs"] is None
    assert empty.data["debt_uzs"] == "60000.00"
    assert empty.data["can_manage"] is True

    saved = client.put(limit_url(customer), {"limit_uzs": "150000"}, format="json")
    assert saved.status_code == 200, saved.data
    assert saved.data["limit_uzs"] == "150000.00"
    assert saved.data["available_uzs"] == "90000.00"
    assert saved.data["updated_by_name"]
    # Saving the same value again writes no second audit row.
    assert client.put(limit_url(customer), {"limit_uzs": "150000.00"}, format="json").status_code == 200
    assert client.put(limit_url(customer), {"limit_uzs": "90000"}, format="json").data["available_uzs"] == "30000.00"
    removed = client.delete(limit_url(customer))
    assert removed.status_code == 200
    assert removed.data["limit_uzs"] is None
    assert not CounterpartyDebtLimit.objects.exists()

    changes = [
        log.changes["limit_uzs"]
        for log in AuditLog.objects.filter(action=AuditAction.DEBT_LIMIT_CHANGE).order_by("pk")
    ]
    assert changes == [
        {"old": None, "new": "150000.00"},
        {"old": "150000.00", "new": "90000.00"},
        {"old": "90000.00", "new": None},
    ]


@pytest.mark.parametrize("value", ["-1", "1000000000000", "abc", ""])
def test_limit_value_is_validated(tenant, owner, customer, value):
    response = client_for(owner, tenant).put(limit_url(customer), {"limit_uzs": value}, format="json")
    assert response.status_code == 400
    assert not CounterpartyDebtLimit.objects.exists()


def test_cashier_reads_the_limit_but_cannot_change_it(tenant, owner, customer):
    set_limit(customer, "100000", owner)
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    read = cashier.get(limit_url(customer))
    assert read.status_code == 200
    assert read.data["available_uzs"] == "40000.00"
    assert read.data["can_manage"] is False
    assert cashier.put(limit_url(customer), {"limit_uzs": "1"}, format="json").status_code == 403
    assert cashier.delete(limit_url(customer)).status_code == 403
    nobody = client_for(staff_with(tenant, "catalog.view_product"), tenant)
    assert nobody.get(limit_url(customer)).status_code == 403


def test_staff_with_the_permission_manages_limits(tenant, customer):
    manager = client_for(staff_with(tenant, "sales.manage_debt_limit"), tenant)
    assert manager.put(limit_url(customer), {"limit_uzs": "5000"}, format="json").status_code == 200
    assert CounterpartyDebtLimit.objects.get().limit_uzs == Decimal("5000.00")


def test_another_shop_cannot_see_or_set_the_limit(tenant, owner, customer):
    set_limit(customer, "100000", owner)
    other_shop = TenantFactory()
    stranger = client_for(staff_with(other_shop, "sales.manage_debt_limit"), other_shop)
    assert stranger.get(limit_url(customer)).status_code == 404
    assert stranger.put(limit_url(customer), {"limit_uzs": "1"}, format="json").status_code == 404
    assert stranger.delete(limit_url(customer)).status_code == 404
    assert CounterpartyDebtLimit.objects.get().limit_uzs == Decimal("100000.00")


def test_customer_list_and_card_show_the_limit_without_extra_queries(
    tenant, owner, django_assert_max_num_queries
):
    client = client_for(owner, tenant)
    first = CounterpartyFactory(tenant=tenant)
    set_limit(first, "1000", owner)
    with django_assert_max_num_queries(50) as one_row:
        client.get(CUSTOMERS)
    for _ in range(4):
        set_limit(CounterpartyFactory(tenant=tenant), "2000", owner)
    CounterpartyFactory(tenant=tenant)
    with django_assert_max_num_queries(len(one_row.captured_queries)):
        rows = client.get(CUSTOMERS).data
    limits = sorted(str(row["debt_limit_uzs"]) for row in rows)
    assert limits == ["1000.00", "2000.00", "2000.00", "2000.00", "2000.00", "None"]
    assert client.get(f"{CUSTOMERS}{first.pk}/").data["debt_limit_uzs"] == "1000.00"


# Desktop register -----------------------------------------------------------------


def test_limits_stay_out_of_the_desktop_replica():
    from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES

    # Counterparty's own columns are compared by installed desktop apps.
    assert "sales.counterpartydebtlimit" not in LABELS
    assert "debt_limit" not in {field.name for field in Counterparty._meta.fields}
    for path in ("sales/debt-limits/5/",):
        assert path.startswith(LIVE_ONLY_PREFIXES)
        for method in ("PUT", "DELETE", "POST", "PATCH"):
            assert not allowed(method, path)
