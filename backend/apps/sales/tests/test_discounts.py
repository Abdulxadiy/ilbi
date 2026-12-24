"""F-03: discounts at the till, per line and per receipt, as a percent or an amount."""

import hashlib
import json
from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.core import signing
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.analytics.services.daily_summary_service import DailySummaryService
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core.formatting import format_money
from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.local import set_state
from apps.desktop_sync.models import SyncDevice
from apps.desktop_sync.protocol import LOCAL_ID_START, replaying
from apps.desktop_sync.snapshots import LABELS, export_snapshot
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from apps.accounts.models import DeputyTerm
from apps.sales.discounts import DEFAULT_MAX_PERCENT, DiscountError, check_limit, max_discount_percent, plan_discounts
from apps.sales.models import PosSettings, Sale, SaleItem
from apps.sales.services import SaleService
from apps.sales.tasks import notify_sale_task
from tests.factories import CounterpartyFactory, EmployeeFactory, ProductVariantFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"
SETTINGS = "/api/v1/sales/pos-settings/"


def staff_with(tenant, *codes):
    user = StaffFactory()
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


def goods(tenant, owner, name, price):
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category__tenant=tenant, product__name=name,
        price_recommended=Decimal(price), price_min=Decimal(price),
    )
    StockService.intake(
        tenant=tenant, product_variant=variant, quantity=Decimal("100"), cost_price=Decimal("5000"), created_by=owner
    )
    return variant


@pytest.fixture
def apples(tenant, owner):
    return goods(tenant, owner, "Olma", "10000.00")


@pytest.fixture
def honey(tenant, owner):
    return goods(tenant, owner, "Asal", "25000.00")


def line(variant, quantity, price, discount=None):
    item = {"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": str(price)}
    if discount:
        item["discount"] = {"kind": discount[0], "value": str(discount[1])}
    return item


def sale_body(*items, discount=None, **extra):
    body = {"items": list(items), "payment_type": "cash", **extra}
    if discount:
        body["discount"] = {"kind": discount[0], "value": str(discount[1])}
    return body


# --- How a discount is counted -------------------------------------------------------


def test_receipt_discount_is_shared_to_the_tiyin():
    plan = plan_discounts(
        [(3, "C", Decimal("10000"), None), (1, "A", Decimal("10000"), None), (2, "B", Decimal("10000"), None)],
        {"kind": "amount", "value": Decimal("100")},
    )
    # The extra tiyin goes to the largest remainder; on a tie, to the smaller variant id.
    assert [(row.key, row.receipt_cut) for row in plan.lines] == [
        (1, Decimal("33.34")), (2, Decimal("33.33")), (3, Decimal("33.33")),
    ]
    assert sum(row.receipt_cut for row in plan.lines) == Decimal("100.00")

    uneven = plan_discounts(
        [(1, "A", Decimal("7.00"), None), (2, "B", Decimal("3.00"), None)], {"kind": "amount", "value": Decimal("0.05")}
    )
    assert [row.receipt_cut for row in uneven.lines] == [Decimal("0.04"), Decimal("0.01")]

    by_percent = plan_discounts(
        [(1, "A", Decimal("9999.99"), {"kind": "percent", "value": Decimal("15")}), (2, "B", Decimal("5000"), None)],
        {"kind": "percent", "value": Decimal("10")},
    )
    first, second = by_percent.lines
    assert first.line_cut == Decimal("1500.00")  # 1 499.9985 rounded half up
    assert by_percent.receipt_cut == Decimal("1350.00")  # 10% of 8 499.99 + 5 000
    assert first.receipt_cut + second.receipt_cut == Decimal("1350.00")
    assert first.final + second.final == Decimal("12149.99")


@pytest.mark.parametrize(
    ("lines", "receipt", "message"),
    [
        ([(1, "Olma", Decimal("1000"), {"kind": "amount", "value": Decimal("1000")})], None, "«Olma» uchun chegirma summadan kam"),
        ([(1, "Olma", Decimal("1000"), {"kind": "percent", "value": Decimal("100")})], None, "100 dan kichik"),
        ([(1, "Olma", Decimal("0.10"), {"kind": "percent", "value": Decimal("1")})], None, "0 so‘mga yaxlitlandi"),
        ([(1, "Olma", Decimal("1000"), None)], {"kind": "amount", "value": Decimal("1000")}, "Chek uchun chegirma summadan kam"),
        # The receipt's share would leave the tiny line with nothing.
        ([(1, "Tugma", Decimal("0.01"), None), (2, "Olma", Decimal("100"), None)], {"kind": "amount", "value": Decimal("100")},
         "«Tugma» qatorida pul qolmaydi"),
    ],
)
def test_impossible_discounts_are_refused(lines, receipt, message):
    with pytest.raises(DiscountError, match=message):
        plan_discounts(lines, receipt)


def test_limit_counts_a_lines_own_discount_and_its_receipt_share_together():
    at_limit = plan_discounts([(1, "Olma", Decimal("10000"), {"kind": "percent", "value": Decimal("10")})])
    check_limit(at_limit, Decimal("10"))
    by_amount = plan_discounts([(1, "Olma", Decimal("10000"), {"kind": "amount", "value": Decimal("1000")})])
    check_limit(by_amount, Decimal("10"))
    over_by_a_tiyin = plan_discounts([(1, "Olma", Decimal("10000"), {"kind": "amount", "value": Decimal("1000.01")})])
    with pytest.raises(DiscountError, match="«Olma» uchun jami chegirma 10.01%"):
        check_limit(over_by_a_tiyin, Decimal("10"))
    both = plan_discounts(
        [(1, "Olma", Decimal("10000"), {"kind": "percent", "value": Decimal("10")}), (2, "Asal", Decimal("10000"), None)],
        {"kind": "percent", "value": Decimal("1")},
    )
    with pytest.raises(DiscountError, match=r"Chegirma chegarasi 10%: «Olma» uchun jami chegirma 10.9%"):
        check_limit(both, Decimal("10"))
    check_limit(both, Decimal("10.9"))


# --- At the till ----------------------------------------------------------------------


def test_line_and_receipt_discounts_reach_every_total(tenant, owner, apples, honey):
    response = client_for(owner, tenant).post(
        SALES,
        sale_body(line(apples, 3, "10000", ("percent", 10)), line(honey, 2, "25000"), discount=("amount", "7700")),
        format="json",
    )
    assert response.status_code == 201, response.data
    sale = Sale.objects.get()
    assert sale.total_amount == Decimal("69300.00")
    assert sale.subtotal_amount == Decimal("69300.00") and sale.tax_amount == Decimal("0.00")
    apple_line = sale.items.get(product_variant=apples)
    honey_line = sale.items.get(product_variant=honey)
    # The price stays as sold; the line's money is after the discount.
    assert (apple_line.unit_price, apple_line.total_price) == (Decimal("10000.00"), Decimal("24300.00"))
    assert (honey_line.unit_price, honey_line.total_price) == (Decimal("25000.00"), Decimal("45000.00"))
    assert apple_line.product_snapshot["discount"] == {
        "version": 1, "kind": "percent", "value": "10.00", "line": "3000.00", "receipt": "2700.00", "amount": "5700.00",
    }
    assert honey_line.product_snapshot["discount"] == {
        "version": 1, "kind": None, "value": None, "line": "0.00", "receipt": "5000.00", "amount": "5000.00",
    }
    assert apple_line.product_snapshot["product_name"] == "Olma"
    assert sale.receipt_snapshot["discount"] == {
        "version": 1, "kind": "amount", "value": "7700.00", "lines": "3000.00", "receipt": "7700.00",
        "amount": "10700.00", "total_before": "80000.00",
    }
    data = response.data[0]
    assert data["discount"]["amount"] == "10700.00" and data["discount"]["total_before"] == "80000.00"
    items = {item["product_variant"]: item for item in data["items"]}
    assert items[apples.pk]["discount"]["amount"] == "5700.00"
    assert items[honey.pk]["discount"]["kind"] is None
    # Stock and cost are those of a normal sale.
    assert apple_line.cost_price == Decimal("5000.00")
    public = APIClient().get(f"/api/v1/sales/public/receipt/{sale.public_token}/")
    assert public.status_code == 200, public.data
    assert public.data["discount"]["amount"] == "10700.00"
    assert {item["discount"]["amount"] for item in public.data["items"]} == {"5700.00", "5000.00"}


def test_a_sale_without_discount_is_unchanged(tenant, owner, apples):
    response = client_for(owner, tenant).post(SALES, sale_body(line(apples, 2, "10000"), idempotency_key="plain-1"), format="json")
    assert response.status_code == 201
    sale = Sale.objects.get()
    assert "discount" not in sale.receipt_snapshot
    assert "discount" not in sale.items.get().product_snapshot
    assert response.data[0]["discount"] is None and response.data[0]["items"][0]["discount"] is None
    # The fingerprint of a sale without a discount is the one it always had.
    legacy = {
        "payment_type": "cash", "counterparty": None, "partner": False,
        "items": [{"variant": apples.pk, "quantity": "2", "price": "1E+4"}],
    }
    assert sale.request_fingerprint == hashlib.sha256(json.dumps(legacy, sort_keys=True).encode()).hexdigest()


def test_vat_on_top_is_worked_out_after_the_discount(tenant, owner, apples):
    tenant.is_vat_payer, tenant.vat_rate, tenant.price_includes_vat = True, Decimal("12.00"), False
    tenant.save(update_fields=["is_vat_payer", "vat_rate", "price_includes_vat"])
    response = client_for(owner, tenant).post(SALES, sale_body(line(apples, 1, "10000", ("percent", 10))), format="json")
    assert response.status_code == 201, response.data
    item = SaleItem.objects.get()
    assert (item.net_amount, item.tax_amount, item.total_price) == (Decimal("9000.00"), Decimal("1080.00"), Decimal("10080.00"))
    # The customer saved the VAT on the discount too: 11 200 before, 10 080 after.
    assert item.product_snapshot["discount"]["amount"] == "1120.00"
    assert Sale.objects.get().receipt_snapshot["discount"]["total_before"] == "11200.00"


def test_staff_need_the_permission_and_stay_within_the_limit(tenant, owner, apples):
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    refused = cashier.post(SALES, sale_body(line(apples, 1, "10000", ("percent", 5))), format="json")
    assert refused.status_code == 400
    assert "Chegirma berishga ruxsatingiz yo‘q" in refused.data["detail"]
    assert cashier.post(SALES, sale_body(line(apples, 1, "10000")), format="json").status_code == 201

    senior = client_for(staff_with(tenant, "sales.add_sale", "sales.give_discount"), tenant)
    over = senior.post(SALES, sale_body(line(apples, 1, "10000", ("percent", 15))), format="json")
    assert over.status_code == 400
    assert over.data["detail"].startswith("Chegirma chegarasi 10%")
    receipt_over = senior.post(SALES, sale_body(line(apples, 2, "10000"), discount=("amount", "2001")), format="json")
    assert receipt_over.status_code == 400
    assert senior.post(SALES, sale_body(line(apples, 1, "10000", ("percent", 10))), format="json").status_code == 201

    assert client_for(owner, tenant).patch(SETTINGS, {"max_discount_percent": "20"}, format="json").status_code == 200
    assert senior.post(SALES, sale_body(line(apples, 1, "10000", ("percent", 15))), format="json").status_code == 201
    # The owner has no limit.
    owner_sale = client_for(owner, tenant).post(SALES, sale_body(line(apples, 1, "10000", ("percent", 60))), format="json")
    assert owner_sale.status_code == 201
    assert Sale.objects.filter(tenant=tenant).count() == 4


def test_the_owners_deputy_has_no_limit_either(tenant, owner, apples):
    user = staff_with(tenant, "sales.add_sale")
    DeputyTerm.objects.create(
        tenant=tenant, employee=user.employments.get(), user=user, owner=owner, owner_name="Do‘kon egasi",
    )
    deputy = client_for(user, tenant)
    assert deputy.get(SETTINGS).data["discount_limit_percent"] is None
    sold = deputy.post(SALES, sale_body(line(apples, 1, "10000", ("percent", 60))), format="json")
    assert sold.status_code == 201, sold.data


def test_till_settings_tell_each_user_what_they_may_give(tenant, owner):
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    senior = client_for(staff_with(tenant, "sales.add_sale", "sales.give_discount"), tenant)
    manager = client_for(staff_with(tenant, "tenants.manage_settings"), tenant)
    seen = cashier.get(SETTINGS).data
    assert (seen["can_give_discount"], seen["discount_limit_percent"], seen["max_discount_percent"]) == (False, "10.00", "10.00")
    assert senior.get(SETTINGS).data["can_give_discount"] is True
    own = client_for(owner, tenant).get(SETTINGS).data
    assert (own["can_give_discount"], own["discount_limit_percent"]) == (True, None)

    assert cashier.patch(SETTINGS, {"max_discount_percent": "50"}, format="json").status_code == 403
    assert manager.patch(SETTINGS, {"max_discount_percent": "101"}, format="json").status_code == 400
    assert manager.patch(SETTINGS, {}, format="json").status_code == 400
    saved = manager.patch(SETTINGS, {"max_discount_percent": "12.5"}, format="json")
    assert saved.status_code == 200, saved.data
    assert saved.data["max_discount_percent"] == "12.50"
    # Only what was sent changes.
    assert saved.data["sale_message_target"] == "both"
    log = AuditLog.objects.get(action=AuditAction.TENANT_UPDATE, target_model="PosSettings")
    assert log.changes == {"max_discount_percent": {"old": "10.00", "new": "12.50"}}
    assert "12.5%" in log.description
    assert max_discount_percent(tenant) == Decimal("12.50")


def test_the_discount_is_part_of_the_idempotent_cart(tenant, owner, apples):
    client = client_for(owner, tenant)
    body = sale_body(line(apples, 2, "10000", ("percent", 10)), idempotency_key="disc-1")
    first = client.post(SALES, body, format="json")
    again = client.post(SALES, body, format="json")
    assert first.status_code == again.status_code == 201
    assert again.data == first.data
    changed = client.post(SALES, sale_body(line(apples, 2, "10000", ("percent", 12)), idempotency_key="disc-1"), format="json")
    assert changed.status_code == 400
    assert "Idempotency" in changed.data["detail"]
    assert Sale.objects.count() == 1


def test_returning_goods_gives_back_what_was_paid_for_them(tenant, owner, apples):
    client = client_for(owner, tenant)
    client.post(SALES, sale_body(line(apples, 3, "10000", ("percent", 10))), format="json")
    item = SaleItem.objects.get()
    assert item.total_price == Decimal("27000.00")
    voided = client.post(f"/api/v1/sales/items/{item.pk}/void/", {"quantity": "1", "reason": "Qaytardi"}, format="json")
    assert voided.status_code == 200, voided.data
    sale = Sale.objects.get()
    assert sale.refunded_amount == Decimal("9000.00")
    today = timezone.localdate()
    row = DailySummaryService.build(tenant=tenant, start=today, end=today)["days"][0]
    assert (row["sales"], row["discount"], row["returned"]) == (Decimal("18000.00"), Decimal("2000.00"), Decimal("9000.00"))


def test_credit_and_its_limit_use_the_discounted_total(tenant, owner, apples):
    from apps.sales.services.debt_limit_service import DebtLimitService

    customer = CounterpartyFactory(tenant=tenant, name="Aziz aka")
    DebtLimitService.set_limit(customer, Decimal("18000"), actor=owner)
    body = sale_body(line(apples, 2, "10000", ("percent", 10)), payment_type="debt", counterparty_id=customer.pk)
    response = client_for(owner, tenant).post(SALES, body, format="json")
    assert response.status_code == 201, response.data
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("18000.00")


def test_no_discount_on_a_transfer_to_another_shop(tenant, owner, apples):
    partner = CounterpartyFactory(tenant=tenant, target_tenant=TenantFactory())
    body = sale_body(line(apples, 1, "10000", ("percent", 5)), payment_type="debt", counterparty_id=partner.pk)
    response = client_for(owner, tenant).post(SALES, body, format="json")
    assert response.status_code == 400
    assert "B2B savdoda chegirma berilmaydi" in response.data["detail"]


@pytest.mark.parametrize(
    ("discount", "field"),
    [({"kind": "percent", "value": "100"}, "value"), ({"kind": "amount", "value": "0"}, "value"), ({"kind": "half"}, "kind")],
)
def test_malformed_discounts_are_refused(tenant, owner, apples, discount, field):
    body = sale_body(line(apples, 1, "10000"))
    body["items"][0]["discount"] = discount
    response = client_for(owner, tenant).post(SALES, body, format="json")
    assert response.status_code == 400
    assert field in response.data["items"][0]["discount"]


# --- Shift, reports, messages ----------------------------------------------------------


def test_z_report_and_messages_show_the_discount(tenant, owner, apples, honey, django_capture_on_commit_callbacks):
    client = client_for(owner, tenant)
    client.post(SALES, sale_body(line(apples, 3, "10000", ("percent", 10)), line(honey, 2, "25000"), discount=("amount", "7700")), format="json")
    client.post(SALES, sale_body(line(apples, 1, "10000")), format="json")
    status = client.get("/api/v1/cashbox/shift/current/")
    assert status.status_code == 200
    assert status.data["discount_uzs"] == "10700.00"
    assert status.data["total_sale_cash_uzs"] == "79300.00"
    closed = client.post(
        "/api/v1/cashbox/shift/close/", {"actual_cash_uzs": "79300", "actual_cash_usd": "0"}, format="json"
    )
    assert closed.status_code in (200, 201), closed.data
    reports = client.get("/api/v1/cashbox/reports/")
    assert reports.status_code == 200
    report = reports.data[0]
    assert report["discount_uzs"] == "10700.00" and report["discount_usd"] == "0.00"
    detail = client.get(f"/api/v1/cashbox/reports/{report['id']}/").data
    assert detail["discount_uzs"] == "10700.00"
    from apps.cashbox.models import DailyCashReport

    saved = DailyCashReport.objects.get()
    assert "Chegirma (savdodan ayrilgan): <code>10,700.00 UZS</code>" in CashboxService.format_daily_telegram_report(saved)
    assert "Chegirma (savdodan ayrilgan): `10,700.00 UZS`" in CashboxService.format_daily_report_message(saved)


def test_sale_message_on_telegram_names_the_discount(tenant, owner, apples, monkeypatch):
    from apps.tg_bot.models import TelegramContact

    owner.phone_number = "+998901112299"
    owner.save(update_fields=["phone_number"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="777")
    tenant.notify_on_sale = True
    tenant.save(update_fields=["notify_on_sale"])
    sent = []
    monkeypatch.setattr("apps.sales.tasks.send_async_telegram_message_task.delay", lambda *args, **kwargs: sent.append(args))
    client_for(owner, tenant).post(SALES, sale_body(line(apples, 2, "10000", ("amount", "1500"))), format="json")
    assert notify_sale_task(Sale.objects.get().pk) is True
    assert f"Summa: {format_money(Decimal('18500'), 'UZS')}" in sent[-1][1]
    assert f"Chegirma: {format_money(Decimal('1500'), 'UZS')}" in sent[-1][1]


# --- The offline desktop register ------------------------------------------------------


def test_discounts_travel_inside_rows_the_desktop_already_copies(tenant, owner, apples):
    assert "sales.possettings" not in LABELS
    client_for(owner, tenant).post(SALES, sale_body(line(apples, 1, "10000", ("percent", 10))), format="json")
    rows = {row["model"]: row["fields"] for row in export_snapshot(tenant)["rows"] if row["model"] in ("sales.sale", "sales.saleitem")}
    assert rows["sales.sale"]["receipt_snapshot"]["discount"]["amount"] == "1000.00"
    assert rows["sales.saleitem"]["product_snapshot"]["discount"]["line"] == "1000.00"


def test_desktop_register_checks_the_limit_the_cloud_sent(tenant, owner):
    PosSettings.objects.create(tenant=tenant, max_discount_percent=Decimal("25"))
    client = APIClient()
    client.force_authenticate(owner)
    device = SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )
    snapshot = client.get(f"/api/v1/sync/snapshot/?device_id={device.pk}")
    assert snapshot.status_code == 200
    assert snapshot.data["pos_policy"] == {
        "max_discount_percent": "25.00", "promotions": [],
        "barcodes": {}, "scale": {"prefixes": [], "code_length": 5, "plu": {}},
        "stock_minimums": {"goods": {}, "categories": {}},
    }
    with override_settings(DESKTOP_MODE=True):
        assert max_discount_percent(tenant) == DEFAULT_MAX_PERCENT
        set_state("pos_policy", snapshot.data["pos_policy"])
        assert max_discount_percent(tenant) == Decimal("25.00")
        set_state("pos_policy", {"max_discount_percent": "kop"})
        assert max_discount_percent(tenant) == DEFAULT_MAX_PERCENT


def test_cloud_records_a_desktop_sale_as_it_happened(tenant, owner, apples):
    # The register checked the giver's permission and limit; the replay must not refuse it.
    cashier = staff_with(tenant, "sales.add_sale")
    token = replaying.set(True)
    try:
        sales = SaleService.create_sale(
            tenant=tenant, user=cashier,
            items_data=[{"product_variant_id": apples.pk, "quantity": Decimal("1"), "unit_price": Decimal("10000"),
                         "discount": {"kind": "percent", "value": Decimal("40")}}],
        )
    finally:
        replaying.reset(token)
    assert sales[0].total_amount == Decimal("6000.00")


@override_settings(DEBUG=True)
def test_replayed_desktop_sale_matches_the_registers_totals(tenant, owner, apples):
    device = SyncDevice.objects.create(
        user_id=owner.pk, tenant_id=tenant.pk, name="Kassa", token_version=owner.token_version,
        lease_until=timezone.now() + timedelta(days=7),
    )
    ticket = signing.dumps(
        {"device_id": str(device.pk), "user_id": owner.pk, "token_version": owner.token_version},
        salt="ilbi-offline-actor", compress=True,
    )
    from apps.cashbox.models import CashShift

    shift = CashShift.objects.get(tenant=tenant, closed_at__isnull=True)
    payload = {
        "id": str(uuid4()), "path": "sales/", "method": "POST", "dependencies": [], "actor_ticket": ticket,
        "occurred_at": timezone.now().isoformat(),
        "body": sale_body(line(apples, 2, "10000", ("percent", 10)), discount=("amount", "1000")),
        "created": [
            {"model": "sales.sale", "id": LOCAL_ID_START, "fields": {
                "receipt_number": f"O{device.id.hex[:6]}-20261206-0001", "public_token": "B" * 48,
                "total_amount": "17000.00", "shift_id": shift.pk,
            }},
            {"model": "sales.saleitem", "id": LOCAL_ID_START + 1, "fields": {
                "unit_price": "10000.00", "quantity": "2.000", "total_price": "17000.00",
                "net_amount": "17000.00", "tax_amount": "0.00",
            }},
        ],
    }
    result = apply_operation(owner, device.pk, payload)
    sale = Sale.objects.get(pk=result["id_map"][str(LOCAL_ID_START)])
    assert sale.total_amount == Decimal("17000.00")
    assert sale.receipt_snapshot["discount"]["amount"] == "3000.00"


# --- The price itself is free --------------------------------------------------------


def test_the_cashier_sells_at_any_price_without_the_discount_right(tenant, owner):
    """The owner's rule: a lowered price is only pointed out at the till, never refused."""
    goods_row = goods(tenant, owner, "Choy", "10000.00")
    cashier = client_for(staff_with(tenant, "sales.add_sale"), tenant)
    assert cashier.post(SALES, sale_body(line(goods_row, 1, "1")), format="json").status_code == 201
    # The shop's discount limit counts discounts, not the price.
    senior = client_for(staff_with(tenant, "sales.add_sale", "sales.give_discount"), tenant)
    assert senior.post(SALES, sale_body(line(goods_row, 1, "5000")), format="json").status_code == 201
