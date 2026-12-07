"""F-04: one receipt paid partly in cash, partly by card and partly on credit."""

from datetime import timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from django.core import signing
from django.test import override_settings
from django.utils import timezone
from openpyxl import load_workbook
from rest_framework.test import APIClient

from apps.analytics.services.analytics_service import AnalyticsService
from apps.analytics.services.daily_summary_service import DailySummaryService
from apps.analytics.services.period_report_service import PeriodReportService
from apps.desktop_sync.cloud import apply_operation
from apps.desktop_sync.models import SyncDevice
from apps.desktop_sync.protocol import LOCAL_ID_START
from apps.desktop_sync.snapshots import export_snapshot
from apps.inventory.models import Stock
from apps.inventory.services import StockService
from apps.sales import payments
from apps.sales.models import Sale, SaleItem
from apps.sales.models.sale_model import SaleRefund
from apps.sales.tasks import notify_sale_task
from tests.factories import CounterpartyFactory, ProductVariantFactory, TenantFactory

pytestmark = pytest.mark.django_db

SALES = "/api/v1/sales/"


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
        tenant=tenant, product_variant=variant, quantity=Decimal("100"), cost_price=Decimal("6000"), created_by=owner
    )
    return variant


@pytest.fixture
def customer(tenant):
    return CounterpartyFactory(tenant=tenant, name="Aziz aka")


def body(variant, quantity, *, parts=None, payment_type="mixed", **extra):
    data = {
        "items": [{"product_variant_id": variant.pk, "quantity": str(quantity), "unit_price": "10000"}],
        "payment_type": payment_type,
        **extra,
    }
    if parts is not None:
        data["payments"] = parts
    return data


def sell(client, *args, **kwargs):
    response = client.post(SALES, body(*args, **kwargs), format="json")
    assert response.status_code == 201, response.data
    return Sale.objects.get(pk=response.data[0]["id"]), response.data[0]


THREE_WAYS = {"cash": "50000", "card": "30000", "debt": "20000"}


def test_a_receipt_split_three_ways_keeps_its_parts(tenant, owner, apples, customer):
    sale, data = sell(client_for(owner, tenant), apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    assert sale.payment_type == Sale.PAYMENT_MIXED
    assert sale.receipt_snapshot["payment"] == {
        "version": 1, "parts": {"cash": "50000.00", "card": "30000.00", "debt": "20000.00"},
    }
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("20000.00")
    assert data["payment_parts"] == {"cash": "50000.00", "card": "30000.00", "debt": "20000.00"}
    assert data["payment_type_display"] == "Aralash: naqd 50 000, karta 30 000, nasiya 20 000"


def test_a_receipt_paid_one_way_reads_the_same_as_before(tenant, owner, apples):
    sale, data = sell(client_for(owner, tenant), apples, 2, payment_type="card")
    assert "payment" not in sale.receipt_snapshot
    assert data["payment_parts"] == {"card": "20000.00"}
    assert data["payment_type_display"] == "Karta"


def test_a_mix_that_leaves_one_kind_is_saved_as_that_kind(tenant, owner, apples):
    sale, _ = sell(client_for(owner, tenant), apples, 3, parts={"cash": "0", "card": "30000"})
    assert sale.payment_type == Sale.PAYMENT_CARD
    assert "payment" not in sale.receipt_snapshot


@pytest.mark.parametrize(
    "parts, message",
    [
        ({"cash": "50000", "card": "40000"}, "To‘lov qismlari jami 90 000 so‘m, chek esa 100 000 so‘m"),
        ({"cash": "50000", "card": "50000.50"}, "To‘lov qismlari jami 100 000.50 so‘m"),
        ({"cash": "0", "card": "0"}, "naqd, karta, nasiya yoki bonus summasi kiritilishi kerak"),
    ],
)
def test_the_parts_must_add_up_to_the_receipt(tenant, owner, apples, parts, message):
    response = client_for(owner, tenant).post(SALES, body(apples, 10, parts=parts), format="json")
    assert response.status_code == 400
    assert message in str(response.data)
    assert not Sale.objects.exists()
    assert Stock.objects.get(product_variant=apples).quantity == Decimal("100")


@pytest.mark.parametrize(
    "extra, message",
    [
        ({"payments": {"cash": "-5", "card": "100005"}}, "0"),
        ({"payments": {"cash": "1.234", "card": "1"}}, "2"),
        ({"payment_type": "cash", "payments": {"cash": "100000"}}, "faqat aralash to‘lovda"),
        ({"payments": None}, "naqd, karta, nasiya yoki bonus summasi"),
    ],
)
def test_malformed_parts_are_refused(tenant, owner, apples, extra, message):
    response = client_for(owner, tenant).post(SALES, {**body(apples, 10), **extra}, format="json")
    assert response.status_code == 400, response.data
    assert message in str(response.data)


def test_the_credit_part_needs_a_customer_within_their_limit(tenant, owner, apples, customer):
    from apps.sales.services.debt_limit_service import DebtLimitService

    client = client_for(owner, tenant)
    response = client.post(SALES, body(apples, 10, parts=THREE_WAYS), format="json")
    assert response.status_code == 400
    assert "kontragent tanlanishi shart" in str(response.data)

    DebtLimitService.set_limit(customer, Decimal("15000"), actor=owner)
    response = client.post(SALES, body(apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk), format="json")
    assert response.status_code == 400
    assert response.data["code"] == "debt_limit_exceeded"

    # Only the credit part counts against the limit.
    sale, _ = sell(client, apples, 10, parts={"cash": "85000", "debt": "15000"}, counterparty_id=customer.pk)
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("15000.00")
    assert sale.payment_type == Sale.PAYMENT_MIXED


def test_a_due_date_goes_with_a_credit_part_only(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    due = (timezone.localdate() + timedelta(days=10)).isoformat()
    refused = client.post(
        SALES, body(apples, 10, parts={"cash": "60000", "card": "40000"}, counterparty_id=customer.pk, debt_due_date=due),
        format="json",
    )
    assert refused.status_code == 400
    assert "faqat nasiya savdosida" in str(refused.data)
    sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk, debt_due_date=due)
    customer.refresh_from_db()
    assert customer.debt_due_date.isoformat() == due


def test_no_mixed_payment_on_a_transfer_to_another_shop(tenant, owner, apples):
    partner = CounterpartyFactory(tenant=tenant, target_tenant=TenantFactory())
    response = client_for(owner, tenant).post(
        SALES, body(apples, 10, parts={"cash": "50000", "debt": "50000"}, counterparty_id=partner.pk), format="json",
    )
    assert response.status_code == 400
    assert "B2B" in str(response.data)


def test_the_parts_are_part_of_the_idempotent_cart(tenant, owner, apples):
    client = client_for(owner, tenant)
    key = str(uuid4())
    first = client.post(SALES, body(apples, 10, parts={"cash": "60000", "card": "40000"}, idempotency_key=key), format="json")
    again = client.post(SALES, body(apples, 10, parts={"cash": "60000", "card": "40000"}, idempotency_key=key), format="json")
    assert first.status_code == 201 and again.status_code == 201
    assert again.data[0]["id"] == first.data[0]["id"]
    other = client.post(SALES, body(apples, 10, parts={"cash": "50000", "card": "50000"}, idempotency_key=key), format="json")
    assert other.status_code == 400
    assert "boshqa savat" in str(other.data)
    assert Sale.objects.count() == 1


def test_the_z_report_counts_each_part_under_its_kind(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    sell(client, apples, 1, payment_type="cash")
    status = client.get("/api/v1/cashbox/shift/current/").data
    assert status["total_sale_cash_uzs"] == "60000.00"
    assert status["total_sale_card_uzs"] == "30000.00"
    assert status["total_sale_debt_uzs"] == "20000.00"
    # Only the cash part is in the drawer.
    assert Decimal(status["expected_cash_uzs"]) == Decimal("60000.00")


def test_returns_take_the_credit_back_first_then_cash_then_card(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    sale, _ = sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    item = SaleItem.objects.get(sale=sale)
    voided = client.post(f"/api/v1/sales/items/{item.pk}/void/", {"quantity": "3", "reason": "Qaytardi"}, format="json")
    assert voided.status_code == 200, voided.data
    refunds = {row.payment_type: row for row in SaleRefund.objects.filter(sale=sale)}
    assert {kind: row.amount for kind, row in refunds.items()} == {"debt": Decimal("20000.00"), "cash": Decimal("10000.00")}
    assert refunds["debt"].shift_id is None and refunds["cash"].shift_id is not None
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("0.00")
    sale.refresh_from_db()
    assert payments.remaining_parts(sale) == {"cash": Decimal("40000.00"), "card": Decimal("30000.00"), "debt": Decimal("0.00")}

    whole = client.post(f"/api/v1/sales/{sale.pk}/void/", {"reason": "Hammasini qaytardi"}, format="json")
    assert whole.status_code == 200, whole.data
    totals = {}
    for row in SaleRefund.objects.filter(sale=sale):
        totals[row.payment_type] = totals.get(row.payment_type, Decimal("0")) + row.amount
    assert totals == {"debt": Decimal("20000.00"), "cash": Decimal("50000.00"), "card": Decimal("30000.00")}
    customer.refresh_from_db()
    assert customer.debt_balance_uzs == Decimal("0.00")

    status = client.get("/api/v1/cashbox/shift/current/").data
    assert status["refund_cash_uzs"] == "50000.00"
    assert status["refund_card_uzs"] == "30000.00"
    assert status["voided_debt_uzs"] == "20000.00"
    assert Decimal(status["expected_cash_uzs"]) == Decimal("0.00")


def test_reports_share_a_mixed_receipt_by_what_is_left_of_it(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    sale, _ = sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    sell(client, apples, 2, payment_type="card")
    item = SaleItem.objects.get(sale=sale)
    client.post(f"/api/v1/sales/items/{item.pk}/void/", {"quantity": "3", "reason": "Qaytardi"}, format="json")
    today = timezone.localdate()

    row = DailySummaryService.build(tenant=tenant, start=today, end=today)["days"][0]
    assert (row["sales"], row["cash"], row["card"], row["debt"]) == (
        Decimal("90000.00"), Decimal("40000.00"), Decimal("50000.00"), Decimal("0.00"),
    )

    report = PeriodReportService.build(tenant=tenant, start=today, end=today)
    by_kind = {row["key"]: row for row in report["payments"]}
    assert (by_kind["cash"]["receipts"], by_kind["card"]["receipts"], by_kind["debt"]["receipts"]) == (1, 2, 1)
    assert (by_kind["cash"]["amount"], by_kind["card"]["amount"]) == (Decimal("40000.00"), Decimal("50000.00"))
    seller = report["sellers"][0]
    assert (seller["cash"], seller["card"], seller["debt"]) == (Decimal("40000.00"), Decimal("50000.00"), Decimal("0.00"))

    stats = AnalyticsService.get_dashboard_summary(tenant=tenant, period="today")
    methods = stats["payment_methods"]
    assert (methods["cash"]["count"], methods["card"]["count"], methods["debt"]["count"]) == (1, 2, 1)
    assert Decimal(str(methods["cash"]["amount_uzs"])) == Decimal("40000")
    assert Decimal(str(methods["card"]["amount_uzs"])) == Decimal("50000")
    assert Decimal(str(methods["debt"]["amount_uzs"])) == Decimal("0")


def test_sale_lists_find_a_mixed_receipt_under_each_of_its_kinds(tenant, owner, apples, customer):
    client = client_for(owner, tenant)
    mixed, _ = sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    cash, _ = sell(client, apples, 1, payment_type="cash")

    def ids(**params):
        response = client.get(SALES, params)
        assert response.status_code == 200, response.data
        rows = response.data["results"] if isinstance(response.data, dict) else response.data
        return {row["id"] for row in rows}

    assert ids(payment_type="debt") == {mixed.pk}
    assert ids(payment_type="cash") == {mixed.pk, cash.pk}
    assert ids(payment_type="mixed") == {mixed.pk}
    history = client.get(f"/api/v1/sales/counterparties/{customer.pk}/sales/", {"payment_type": "debt"})
    assert history.status_code == 200, history.data
    assert history.data["summary"]["debt_sales_count"] == 1
    assert [row["id"] for row in history.data["sales"]] == [mixed.pk]


def test_exports_and_messages_name_the_parts(tenant, owner, apples, customer, monkeypatch):
    from apps.tg_bot.models import TelegramContact

    owner.phone_number = "+998901112299"
    owner.save(update_fields=["phone_number"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="777")
    tenant.notify_on_sale = True
    tenant.save(update_fields=["notify_on_sale"])
    sent = []
    monkeypatch.setattr("apps.sales.tasks.send_async_telegram_message_task.delay", lambda *args, **kwargs: sent.append(args))
    client = client_for(owner, tenant)
    sale, _ = sell(client, apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    assert notify_sale_task(sale.pk) is True
    assert "To‘lov: Aralash: naqd 50 000, karta 30 000, nasiya 20 000" in sent[-1][1]

    export = client.get("/api/v1/sales/export/")
    assert export.status_code == 200
    sheet = load_workbook(BytesIO(export.content)).active
    values = [cell.value for row in sheet.iter_rows() for cell in row]
    assert "Aralash: naqd 50 000, karta 30 000, nasiya 20 000" in values


def test_the_parts_travel_inside_rows_the_desktop_already_copies(tenant, owner, apples, customer):
    sale, _ = sell(client_for(owner, tenant), apples, 10, parts=THREE_WAYS, counterparty_id=customer.pk)
    rows = {row["model"]: row["fields"] for row in export_snapshot(tenant)["rows"] if row["model"] == "sales.sale"}
    assert rows["sales.sale"]["payment_type"] == "mixed"
    assert rows["sales.sale"]["receipt_snapshot"]["payment"]["parts"]["debt"] == "20000.00"


@override_settings(DEBUG=True)
def test_a_mixed_desktop_sale_is_recorded_as_it_happened(tenant, owner, apples, customer):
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
        "body": body(apples, 2, parts={"cash": "5000", "card": "15000"}),
        "created": [
            {"model": "sales.sale", "id": LOCAL_ID_START, "fields": {
                "receipt_number": f"O{device.id.hex[:6]}-20261207-0001", "public_token": "C" * 48,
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
    assert sale.payment_type == Sale.PAYMENT_MIXED
    assert payments.sale_parts(sale) == {"cash": Decimal("5000.00"), "card": Decimal("15000.00")}


def test_refund_plan_never_loses_money():
    sale = Sale(payment_type=Sale.PAYMENT_CASH, total_amount=Decimal("100"))
    assert payments.plan_refund(sale, Decimal("0.00")) == [("cash", Decimal("0.00"))]
    assert payments.label(Sale(payment_type="mixed", total_amount=Decimal("10"), receipt_snapshot={})) == "Aralash: naqd 10"
