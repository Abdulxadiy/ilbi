"""F-10: bonus points earned on a receipt and spent on the next one."""

from datetime import timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from django.core import signing
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.analytics.services.daily_summary_service import DailySummaryService
from apps.analytics.services.period_report_service import PeriodReportService
from apps.cashbox.services.cashbox_service import CashboxService
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.models import SyncDevice
from apps.desktop_sync.protocol import LOCAL_ID_START
from apps.inventory.services import StockService
from apps.permissions.models import Permission
from apps.sales import bonus, payments
from apps.sales.models import BonusAccount, BonusEntry, BonusRule, Sale
from apps.sales.models.sale_model import SaleRefund
from apps.sales.services.bonus_service import BonusService, BonusServiceError
from apps.sales.services.void_service import VoidService
from apps.sales.tasks import notify_sale_task
from tests.factories import (
    CounterpartyFactory,
    EmployeeFactory,
    OwnerFactory,
    ProductVariantFactory,
    StaffFactory,
    TenantFactory,
)

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"
RULES = "/api/v1/sales/bonus/rules/"
SETTINGS = "/api/v1/sales/bonus/settings/"
REPORT = "/api/v1/sales/bonus/report/"
EXPORT = "/api/v1/sales/bonus/report/export/"
TILL = "/api/v1/sales/bonus/pos/"
POS_SETTINGS = "/api/v1/sales/pos-settings/"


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


@pytest.fixture
def apples(tenant, owner):
    variant = ProductVariantFactory(
        tenant=tenant, product__tenant=tenant, product__category__tenant=tenant, product__name="Olma",
        price_recommended=Decimal("10000"), price_min=Decimal("10000"),
    )
    StockService.intake(
        tenant=tenant, product_variant=variant, quantity=Decimal("500"), cost_price=Decimal("6000"), created_by=owner
    )
    return variant


@pytest.fixture
def customer(tenant):
    return CounterpartyFactory(tenant=tenant, name="Aziz aka", phone_number="+998901234567")


def tier(tenant, owner, percent, low=None, high=None, **extra):
    return BonusService.create(tenant, actor=owner, data={
        "name": extra.pop("name", f"{percent}%"), "percent": Decimal(str(percent)),
        "min_total": Decimal(str(low)) if low is not None else None,
        "max_total": Decimal(str(high)) if high is not None else None, **extra,
    })


def sell(client, variant, quantity, *, parts=None, payment_type="cash", **extra):
    body = {
        "items": [{"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": "10000"}],
        "payment_type": "mixed" if parts else payment_type,
        **extra,
    }
    if parts:
        body["payments"] = parts
    response = client.post(SALES, body, format="json")
    return response


def sold(client, variant, quantity, **kwargs):
    response = sell(client, variant, quantity, **kwargs)
    assert response.status_code == 201, response.data
    return Sale.objects.get(pk=response.data[0]["id"]), response.data[0]


def balance(customer):
    row = BonusAccount.objects.filter(counterparty_id=customer.pk).first()
    return row.balance if row else Decimal("0.00")


# --- The tiers --------------------------------------------------------------------

def test_a_receipt_earns_by_the_tier_it_falls_in(tenant, owner, apples, customer):
    tier(tenant, owner, 1, low=50000, high=200000, name="Oddiy")
    tier(tenant, owner, 3, low=200000, name="Oltin")
    client = client_for(owner, tenant)

    small, _ = sold(client, apples, 2, counterparty_id=customer.pk)  # 20 000: no tier
    assert small.bonus_snapshot is None
    assert balance(customer) == Decimal("0.00")

    middle, data = sold(client, apples, 10, counterparty_id=customer.pk)  # 100 000 at 1%
    assert data["bonus"]["earned"] == "1000.00"
    assert data["bonus"]["rule_name"] == "Oddiy"
    assert balance(customer) == Decimal("1000.00")

    big, data = sold(client, apples, 30, counterparty_id=customer.pk)  # 300 000 at 3%
    assert data["bonus"]["earned"] == "9000.00"
    assert balance(customer) == Decimal("10000.00")
    assert big.bonus_snapshot["percent"] == Decimal("3.00")


def test_overlapping_tiers_give_the_customer_the_better_percent(tenant, owner, apples, customer):
    tier(tenant, owner, 2, low=50000, name="Ikki foiz")
    tier(tenant, owner, 5, low=100000, high=150000, name="Hafta aksiyasi")
    client = client_for(owner, tenant)

    sale, _ = sold(client, apples, 12, counterparty_id=customer.pk)  # 120 000: both fit
    assert sale.bonus_snapshot["rule_name"] == "Hafta aksiyasi"
    assert balance(customer) == Decimal("6000.00")


def test_no_customer_no_points(tenant, owner, apples):
    tier(tenant, owner, 5)
    sale, data = sold(client_for(owner, tenant), apples, 10)
    assert sale.bonus_snapshot is None
    assert data["bonus"] is None
    assert not BonusEntry.objects.exists()


def test_a_stopped_tier_earns_nothing(tenant, owner, apples, customer):
    rule = tier(tenant, owner, 5)
    BonusService.update(rule, actor=owner, data={"is_active": False})
    sale, _ = sold(client_for(owner, tenant), apples, 10, counterparty_id=customer.pk)
    assert sale.bonus_snapshot is None
    assert balance(customer) == Decimal("0.00")


def test_tier_rules_are_checked(tenant, owner):
    with pytest.raises(BonusServiceError, match="nomini"):
        tier(tenant, owner, 5, name=" ")
    with pytest.raises(BonusServiceError, match="foizi"):
        tier(tenant, owner, 0)
    with pytest.raises(BonusServiceError, match="foizi"):
        tier(tenant, owner, 101)
    with pytest.raises(BonusServiceError, match="kichik bo‘lmasin"):
        tier(tenant, owner, 5, low=100000, high=50000)


# --- Spending ---------------------------------------------------------------------

def test_points_pay_part_of_the_next_receipt(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)  # earns 10 000
    assert balance(customer) == Decimal("10000.00")

    sale, data = sold(
        client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk,
    )
    assert sale.payment_type == Sale.PAYMENT_MIXED
    assert payments.sale_parts(sale) == {"cash": Decimal("40000.00"), "bonus": Decimal("10000.00")}
    assert data["payment_parts"] == {"cash": "40000.00", "bonus": "10000.00"}
    assert data["payment_type_display"] == "Aralash: naqd 40 000, bonus 10 000"
    # The points are spent, and the 10% is earned on the money part alone.
    assert data["bonus"]["spent"] == "10000.00"
    assert data["bonus"]["earned"] == "4000.00"
    assert balance(customer) == Decimal("4000.00")


def test_a_receipt_paid_with_points_alone_stays_mixed(tenant, owner, apples, customer):
    tier(tenant, owner, 50)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)  # earns 50 000
    sale, data = sold(client, apples, 2, parts={"bonus": "20000"}, counterparty_id=customer.pk)
    assert sale.payment_type == Sale.PAYMENT_MIXED
    assert data["payment_type_display"] == "Bonus"
    # Nothing was paid with money, so nothing is earned.
    assert data["bonus"]["earned"] == "0.00"
    assert balance(customer) == Decimal("30000.00")


def test_points_above_the_balance_are_refused(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)  # 10 000 points
    response = sell(client, apples, 5, parts={"bonus": "20000", "cash": "30000"}, counterparty_id=customer.pk)
    assert response.status_code == 400
    assert "qoldig‘i" in response.data["detail"]
    assert balance(customer) == Decimal("10000.00")
    assert Sale.objects.count() == 1


def test_the_shop_can_cap_how_much_of_a_receipt_points_cover(tenant, owner, apples, customer):
    tier(tenant, owner, 50)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)  # 50 000 points
    assert client.patch(SETTINGS, {"bonus_max_spend_percent": "30"}, format="json").status_code == 200

    response = sell(client, apples, 5, parts={"bonus": "20000", "cash": "30000"}, counterparty_id=customer.pk)
    assert response.status_code == 400
    assert "ko‘pi bilan 15\u00a0000 UZS" in response.data["detail"]
    sale, _ = sold(client, apples, 5, parts={"bonus": "15000", "cash": "35000"}, counterparty_id=customer.pk)
    assert payments.sale_parts(sale)["bonus"] == Decimal("15000.00")


def test_points_need_a_customer_and_stay_out_of_partner_and_b2b_sales(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    response = sell(client, apples, 5, parts={"bonus": "10000", "cash": "40000"})
    assert response.status_code == 400
    assert "mijozni tanlang" in str(response.data)

    apples.price_partner = Decimal("9000")
    apples.save(update_fields=["price_partner"])
    response = sell(
        client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk,
        is_partner_sale=True,
    )
    assert response.status_code == 400
    assert "Hamkor savdosida bonus" in str(response.data)

    partner = CounterpartyFactory(tenant=tenant, name="Do‘kon", target_tenant=TenantFactory())
    response = sell(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=partner.pk)
    assert response.status_code == 400


def test_paying_with_points_is_its_own_permission(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    sold(client_for(owner, tenant), apples, 10, counterparty_id=customer.pk)
    cashier = staff_with(tenant, "sales.add_sale")
    settings_row = client_for(cashier, tenant).get(POS_SETTINGS)
    assert settings_row.data["can_use_bonus"] is False
    assert settings_row.data["bonus_rules_running"] == 1

    allowed = staff_with(tenant, "sales.add_sale", "sales.use_bonus")
    assert client_for(allowed, tenant).get(POS_SETTINGS).data["can_use_bonus"] is True
    assert client_for(allowed, tenant).get(TILL, {"telefon": "901234567", "chek": "50000"}).data["balance"] == "10000.00"


# --- Returns ----------------------------------------------------------------------

def test_a_return_gives_the_points_back_and_takes_the_earned_ones(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)  # earns 10 000
    sale, data = sold(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk)
    assert balance(customer) == Decimal("4000.00")  # 10 000 spent, 4 000 earned

    VoidService.void_sale(sale=sale, user=owner, reason="Mijoz qaytardi")

    # The points come back; the 4 000 earned on this receipt is taken off again. Cash
    # left the drawer only for the money part.
    assert balance(customer) == Decimal("10000.00")
    refunds = list(SaleRefund.objects.filter(sale=sale).values_list("payment_type", "amount"))
    assert refunds == [("cash", Decimal("40000.00"))]
    kinds = dict(
        BonusEntry.objects.filter(sale=sale).values_list("kind", "amount")
    )
    assert kinds[BonusEntry.KIND_SPEND] == Decimal("-10000.00")
    assert kinds[BonusEntry.KIND_SPEND_RETURN] == Decimal("10000.00")
    assert kinds[BonusEntry.KIND_ACCRUAL_REVERSAL] == Decimal("-4000.00")


def test_half_a_receipt_back_takes_half_the_points(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sale, _ = sold(client, apples, 10, counterparty_id=customer.pk)  # 100 000, earns 10 000
    item = sale.items.get()
    VoidService.void_sale_item(sale_item=item, user=owner, quantity=Decimal("5"), reason="Yarmi qaytdi")
    assert balance(customer) == Decimal("5000.00")
    sale.refresh_from_db()
    assert bonus.earned_amount(sale) == Decimal("10000.00")  # the receipt keeps what it earned


def test_a_customer_who_already_spent_the_points_keeps_what_is_left(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    earning, _ = sold(client, apples, 10, counterparty_id=customer.pk)  # earns 10 000
    sold(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk)
    # 4 000 left (10 000 spent, 4 000 earned on the second receipt).
    assert balance(customer) == Decimal("4000.00")

    VoidService.void_sale(sale=earning, user=owner, reason="Birinchi chek qaytdi")
    # Only 4 000 of the 10 000 can be taken back; the balance never goes below zero.
    assert balance(customer) == Decimal("0.00")
    reversal = BonusEntry.objects.get(sale=earning, kind=BonusEntry.KIND_ACCRUAL_REVERSAL)
    assert reversal.amount == Decimal("-4000.00")
    assert "kechirildi" in reversal.note


def test_the_balance_and_the_ledger_stay_in_step(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    sold(client, apples, 20, counterparty_id=customer.pk)
    sold(client, apples, 5, parts={"bonus": "5000", "cash": "45000"}, counterparty_id=customer.pk)
    entries = BonusEntry.objects.filter(counterparty=customer).order_by("pk")
    total = sum(entry.amount for entry in entries)
    assert total == balance(customer)
    assert entries.last().balance_after == balance(customer)


# --- Corrections by hand ----------------------------------------------------------

def test_the_owner_can_correct_a_balance_with_a_reason(tenant, owner, customer):
    entry = BonusService.correct(customer, actor=owner, amount=Decimal("5000"), note="Eski kartadan o‘tkazildi")
    assert entry.balance_after == Decimal("5000.00")
    taken = BonusService.correct(customer, actor=owner, amount=Decimal("-2000"), note="Xato kiritilgan edi")
    assert taken.amount == Decimal("-2000.00")
    assert balance(customer) == Decimal("3000.00")
    with pytest.raises(BonusServiceError, match="sababini"):
        BonusService.correct(customer, actor=owner, amount=Decimal("100"), note="  ")
    with pytest.raises(BonusServiceError, match="qoldig‘i"):
        BonusService.correct(customer, actor=owner, amount=Decimal("-99999"), note="Juda ko‘p")

    from apps.core.models import AuditLog

    assert AuditLog.objects.filter(action="bonus_correction").count() == 2


def test_a_tier_that_earned_points_is_stopped_not_deleted(tenant, owner, apples, customer):
    rule = tier(tenant, owner, 10)
    sold(client_for(owner, tenant), apples, 10, counterparty_id=customer.pk)
    with pytest.raises(BonusServiceError, match="o‘chirilmaydi"):
        BonusService.delete(rule, actor=owner)
    BonusService.update(rule, actor=owner, data={"is_active": False})
    assert not bonus.active_rules(tenant)
    # A tier nobody used can go.
    spare = tier(tenant, owner, 1, name="Ishlatilmagan")
    BonusService.delete(spare, actor=owner)
    assert not BonusRule.objects.filter(pk=spare.pk).exists()


# --- The API --------------------------------------------------------------------

def test_the_rules_page_shows_each_tier_with_its_results(tenant, owner, apples, customer):
    tier(tenant, owner, 2, low=50000, name="Oddiy")
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    rows = client.get(RULES)
    assert rows.status_code == 200
    row = rows.data["rules"][0]
    assert row["text"] == "50\u00a0000 UZS dan yuqori cheklarga — 2%"
    assert row["earned"] == "2000.00"
    assert row["customers"] == 1
    assert rows.data["max_spend_percent"] == "100.00"

    created = client.post(RULES, {"name": "Oltin", "percent": "4", "min_total": "500000"}, format="json")
    assert created.status_code == 201
    assert client.patch(f"{RULES}{created.data['id']}/", {"percent": "5"}, format="json").data["percent"] == "5.00"
    assert client.delete(f"{RULES}{created.data['id']}/").status_code == 204


def test_the_report_lists_the_customers_and_the_owner_can_export_it(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    sold(client, apples, 5, parts={"bonus": "6000", "cash": "44000"}, counterparty_id=customer.pk)

    report = client.get(REPORT)
    assert report.status_code == 200
    row = report.data["rows"][0]
    assert row["name"] == "Aziz aka"
    assert row["earned"] == "14400.00"  # 10 000 + 10% of 44 000
    assert row["spent"] == "6000.00"
    assert row["balance"] == "8400.00"
    assert row["period_earned"] == "14400.00"
    assert row["period_spent"] == "6000.00"
    assert report.data["totals"]["balance"] == "8400.00"

    export = client.get(EXPORT)
    assert export.status_code == 200
    book = load_workbook(BytesIO(export.content))
    sheet = book["Bonus hisoboti"]
    values = [[cell.value for cell in row] for row in sheet.iter_rows()]
    assert any("Bonus hisoboti" in str(row[0]) for row in values)
    assert any(row[0] == "Aziz aka" for row in values)

    # Staff may read the report but not its file.
    manager = staff_with(tenant, "sales.manage_bonus")
    assert client_for(manager, tenant).get(REPORT).status_code == 200
    assert client_for(manager, tenant).get(EXPORT).status_code == 403
    cashier = staff_with(tenant, "sales.add_sale")
    assert client_for(cashier, tenant).get(REPORT).status_code == 403


def test_the_till_finds_the_customer_by_phone_and_says_what_a_cart_earns(tenant, owner, apples, customer):
    tier(tenant, owner, 3, low=50000, name="Oltin")
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)

    found = client.get(TILL, {"telefon": "90 123 45 67", "chek": "100000"})
    assert found.status_code == 200
    assert found.data["found"] is True
    assert found.data["name"] == "Aziz aka"
    assert found.data["balance"] == "3000.00"
    assert found.data["spendable"] == "3000.00"
    assert found.data["earns"] == "3000.00"
    assert found.data["earns_rule"] == "Oltin"
    assert found.data["rules_running"] == 1

    missing = client.get(TILL, {"telefon": "933334444"})
    assert missing.status_code == 200
    assert missing.data["found"] is False
    assert client.get(TILL, {"telefon": "12"}).status_code == 400

    card = client.get(f"/api/v1/sales/bonus/customer/{customer.pk}/")
    assert card.status_code == 200
    assert [entry["kind"] for entry in card.data["entries"]] == ["accrual"]


def test_another_shop_sees_nothing(tenant, owner, apples, customer, platform_admin):
    tier(tenant, owner, 10)
    sold(client_for(owner, tenant), apples, 10, counterparty_id=customer.pk)
    neighbour_owner = OwnerFactory()
    neighbour = TenantFactory(owner=neighbour_owner)
    EmployeeFactory(
        user=neighbour_owner, tenant=neighbour, is_owner=True, is_active=True, position="Owner",
        hired_by=platform_admin,
    )
    stranger = client_for(neighbour_owner, neighbour)
    assert stranger.get(RULES).data["rules"] == []
    assert stranger.get(REPORT).data["rows"] == []
    assert stranger.get(f"/api/v1/sales/bonus/customer/{customer.pk}/").status_code == 404


# --- The reports ------------------------------------------------------------------

def test_the_shift_the_z_report_and_the_day_count_the_points(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    sold(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk)

    status = CashboxService.get_current_shift_status(tenant)
    assert status["bonus_uzs"] == Decimal("10000.00")
    assert status["total_sale_cash_uzs"] == Decimal("140000.00")
    # The points never reached the drawer.
    assert status["expected_cash_uzs"] == Decimal("140000.00")

    report = CashboxService.close_shift(
        tenant=tenant, user=owner, actual_cash_uzs=Decimal("140000.00"), actual_cash_usd=Decimal("0"),
    )
    totals = CashboxService.discount_totals(report)
    assert totals["bonus_uzs"] == Decimal("10000.00")

    today = timezone.localdate()
    day = DailySummaryService.build(tenant=tenant, start=today, end=today)["days"][0]
    assert day["bonus"] == Decimal("10000.00")
    assert day["cash"] == Decimal("140000.00")
    assert day["cash"] + day["card"] + day["debt"] + day["bonus"] == day["sales"]

    period = PeriodReportService.build(tenant=tenant, start=today, end=today)
    kinds = {row["key"]: row for row in period["payments"]}
    assert kinds["bonus"]["amount"] == Decimal("10000.00")
    assert kinds["bonus"]["receipts"] == 1
    assert kinds["bonus"]["label"] == "Bonus"
    assert period["sellers"][0]["bonus"] == Decimal("10000.00")


def test_the_owner_s_telegram_message_names_the_points(tenant, owner, apples, customer, monkeypatch):
    tier(tenant, owner, 10)
    tenant.notify_on_sale = True
    tenant.save(update_fields=["notify_on_sale"])
    sent = []
    monkeypatch.setattr(
        "apps.tg_bot.recipients.shop_report_chats", lambda *args, **kwargs: ["555"],
    )
    monkeypatch.setattr(
        "apps.sales.tasks.send_async_telegram_message_task.delay",
        lambda chat, text, **kwargs: sent.append(text),
    )
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    sale, _ = sold(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk)
    notify_sale_task(sale.pk)
    assert "Bonus bilan: 10\u00a0000 UZS" in sent[-1]
    assert "Bonus yig‘ildi: 4\u00a0000 UZS" in sent[-1]


def test_the_sales_export_has_a_bonus_column(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client = client_for(owner, tenant)
    sold(client, apples, 10, counterparty_id=customer.pk)
    sold(client, apples, 5, parts={"bonus": "10000", "cash": "40000"}, counterparty_id=customer.pk)
    response = client.get("/api/v1/sales/export/")
    assert response.status_code == 200
    sheet = load_workbook(BytesIO(response.content))["Savdolar"]
    rows = [[cell.value for cell in row] for row in sheet.iter_rows()]
    header = next(row for row in rows if "Bonus bilan" in [str(value) for value in row])
    column = [str(value) for value in header].index("Bonus bilan")
    paid = [row[column] for row in rows if row[0] and str(row[0]).startswith("POS-")]
    assert Decimal(str(paid[0])) + Decimal(str(paid[1])) == Decimal("10000")


# --- The desktop register ---------------------------------------------------------

def test_a_queued_desktop_sale_earns_its_points_when_the_cloud_replays_it(tenant, owner, apples, customer):
    tier(tenant, owner, 10)
    client_for(owner, tenant).post(SALES, {
        "items": [{"product_variant_id": apples.pk, "quantity": "1", "unit_price": "10000"}],
        "payment_type": "cash",
    }, format="json")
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
        "body": {
            "items": [{"product_variant_id": apples.pk, "quantity": "2", "unit_price": "10000"}],
            "payment_type": "cash", "counterparty_id": customer.pk,
        },
        "created": [
            {"model": "sales.sale", "id": LOCAL_ID_START, "fields": {
                "receipt_number": f"O{device.id.hex[:6]}-20261207-0001", "public_token": "D" * 48,
                "total_amount": "20000.00", "shift_id": shift.pk,
            }},
            {"model": "sales.saleitem", "id": LOCAL_ID_START + 1, "fields": {
                "unit_price": "10000.00", "quantity": "2.000", "total_price": "20000.00",
                "net_amount": "20000.00", "tax_amount": "0.00",
            }},
        ],
    }
    result = apply_operation(owner, device.pk, payload)
    sale = Sale.objects.get(pk=result["id_map"][str(LOCAL_ID_START)])
    assert sale.bonus_snapshot["earned"] == Decimal("2000.00")
    assert balance(customer) == Decimal("2000.00")


def test_the_desktop_keeps_no_balances(tenant, owner, apples, customer, settings):
    """The replica carries no tiers and no balances, so nothing bonus is recorded there.

    A receipt paid with points is rung up live instead (desktop_sync.middleware), and a
    sale queued offline earns its points when the cloud replays it (the test above)."""
    from apps.desktop_sync.snapshots import LABELS

    assert not [label for label in LABELS if "bonus" in label]
    tier(tenant, owner, 10)
    BonusService.correct(customer, actor=owner, amount=Decimal("5000"), note="Boshlang‘ich")
    settings.DESKTOP_MODE = True
    try:
        assert bonus.active_rules(tenant) == []
        assert bonus.balance_of(customer) == Decimal("0.00")
        assert bonus.spendable(customer, Decimal("100000"), tenant) == Decimal("0.00")
        sale = Sale.objects.create(
            tenant=tenant, receipt_number="O1-1", sold_by=owner, counterparty=customer,
            currency="UZS", total_amount=Decimal("100000"), payment_type="cash",
        )
        assert bonus.apply_to_sale(sale, counterparty=customer, spent=Decimal("0"), actor=owner) is None
        assert bonus.returned_spend(sale) == Decimal("0.00")
    finally:
        settings.DESKTOP_MODE = False
    assert BonusEntry.objects.count() == 1  # only the correction above
