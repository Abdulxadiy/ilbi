"""Customers on «Mijoz nasiyalari»: edit (phone too), archive and restore, delete for good."""

from decimal import Decimal

import pytest
from rest_framework.test import APIClient

from apps.core.models import AuditAction, AuditLog
from apps.desktop_sync.protocol import allowed
from apps.permissions.models import Permission
from apps.sales.models import Counterparty, CounterpartyDebtLimit, DebtPayment, Sale
from apps.sales.models.counterparty_model import ERASED_NAME, ERASED_PHONE_PREFIX
from apps.sales.services import CounterpartyService, CounterpartyServiceError
from tests.factories import (
    CounterpartyFactory,
    DebtPaymentFactory,
    EmployeeFactory,
    SaleFactory,
    StaffFactory,
)

pytestmark = pytest.mark.django_db

CUSTOMERS = "/api/v1/sales/counterparties/"


def detail_url(counterparty):
    return f"{CUSTOMERS}{counterparty.pk}/"


def delete_url(counterparty):
    return f"{CUSTOMERS}{counterparty.pk}/delete/"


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
        permission, _ = Permission.objects.get_or_create(
            category=category, codename=codename, defaults={"name": codename}
        )
        employee.permissions.add(permission)
    return user


@pytest.fixture
def api(owner, tenant):
    return client_for(owner, tenant)


# --- editing -------------------------------------------------------------------------


def test_phone_can_be_changed_and_stays_unique(api, tenant):
    customer = CounterpartyFactory(tenant=tenant, phone_number="+998901110000")
    CounterpartyFactory(tenant=tenant, phone_number="+998902220000", name="Vali")

    response = api.patch(detail_url(customer), {"phone_number": " +998903330000 "}, format="json")
    assert response.status_code == 200, response.data
    assert response.data["phone_number"] == "+998903330000"

    response = api.patch(detail_url(customer), {"phone_number": "+998902220000"}, format="json")
    assert response.status_code == 400
    assert "allaqachon mavjud" in response.data["detail"]

    for bad in ("   ", "ochirilgan-5"):
        response = api.patch(detail_url(customer), {"phone_number": bad}, format="json")
        assert response.status_code == 400
    customer.refresh_from_db()
    assert customer.phone_number == "+998903330000"


def test_blank_name_is_refused(api, tenant):
    customer = CounterpartyFactory(tenant=tenant, name="Ali")
    response = api.patch(detail_url(customer), {"name": "  "}, format="json")
    assert response.status_code == 400
    customer.refresh_from_db()
    assert customer.name == "Ali"


def test_an_archived_customers_number_points_to_the_archive(tenant):
    CounterpartyFactory(tenant=tenant, phone_number="+998904440000", name="Sardor", is_active=False)
    with pytest.raises(CounterpartyServiceError, match="arxivdagi «Sardor»"):
        CounterpartyService.create(tenant=tenant, name="Yangi", phone_number="+998904440000")
    other = CounterpartyFactory(tenant=tenant)
    with pytest.raises(CounterpartyServiceError, match="Arxiv"):
        CounterpartyService.update(other, phone_number="+998904440000")


# --- archive and restore ---------------------------------------------------------------


def test_archive_list_restore_and_audit(api, owner, tenant):
    kept = CounterpartyFactory(tenant=tenant, name="Faol")
    gone = CounterpartyFactory(tenant=tenant, name="Arxivdagi")

    assert api.delete(detail_url(gone)).status_code == 200
    gone.refresh_from_db()
    assert gone.is_active is False

    names = lambda params: {row["name"] for row in api.get(CUSTOMERS, params).data["results"]}  # noqa: E731
    assert names({"page": 1}) == {"Faol"}
    assert names({"page": 1, "active": "false"}) == {"Arxivdagi"}
    assert names({"page": 1, "active": "all"}) == {"Faol", "Arxivdagi"}
    assert api.get(CUSTOMERS, {"page": 1}).data["summary"]["archived_count"] == 1

    response = api.patch(detail_url(gone), {"is_active": True}, format="json")
    assert response.status_code == 200 and response.data["is_active"] is True

    logs = AuditLog.objects.filter(tenant=tenant, target_model="Counterparty", target_id=str(gone.pk))
    assert set(logs.values_list("action", flat=True)) == {
        AuditAction.COUNTERPARTY_ARCHIVE, AuditAction.COUNTERPARTY_RESTORE,
    }
    assert set(logs.values_list("actor", flat=True)) == {owner.pk}
    assert kept.pk != gone.pk


def test_a_customer_with_debt_cannot_be_archived(api, tenant):
    customer = CounterpartyFactory(tenant=tenant, debt_balance_uzs=Decimal("5000.00"))
    response = api.delete(detail_url(customer))
    assert response.status_code == 400
    customer.refresh_from_db()
    assert customer.is_active is True


# --- delete for good -------------------------------------------------------------------


def test_a_customer_without_history_is_removed(api, tenant):
    customer = CounterpartyFactory(tenant=tenant, name="Bir martalik", phone_number="+998905550000")
    CounterpartyDebtLimit.objects.create(counterparty=customer, tenant=tenant, limit_uzs=Decimal("100000"))

    plan = api.get(delete_url(customer)).data
    assert plan == {
        "id": customer.pk, "name": "Bir martalik", "sales_count": 0, "payments_count": 0,
        "mode": "remove", "blocker": "",
    }
    response = api.post(delete_url(customer))
    assert response.status_code == 200, response.data
    assert not Counterparty.objects.filter(pk=customer.pk).exists()
    assert not CounterpartyDebtLimit.objects.filter(counterparty_id=customer.pk).exists()

    log = AuditLog.objects.get(action=AuditAction.COUNTERPARTY_DELETE, target_id=str(customer.pk))
    assert log.changes["mode"] == "remove" and log.changes["phone_number"] == "+998905550000"
    # The number is free again.
    assert api.post(CUSTOMERS, {"name": "Yangi", "phone_number": "+998905550000"}, format="json").status_code == 201


def test_a_customer_with_history_keeps_the_money_records_without_the_name(api, owner, tenant):
    customer = CounterpartyFactory(tenant=tenant, name="Eski xaridor", phone_number="+998906660000", note="izoh")
    sale = SaleFactory(
        tenant=tenant, counterparty=customer, sold_by=owner, payment_type=Sale.PAYMENT_DEBT,
        total_amount=Decimal("20000.00"),
        receipt_snapshot={"document_parties": {"version": 1, "customer_name": "Eski xaridor",
                                               "customer_phone": "+998906660000"}},
    )
    payment = DebtPaymentFactory(counterparty=customer, amount=Decimal("20000.00"), recorded_by=owner)
    CounterpartyDebtLimit.objects.create(counterparty=customer, tenant=tenant, limit_uzs=Decimal("100000"))

    plan = api.get(delete_url(customer)).data
    assert (plan["mode"], plan["sales_count"], plan["payments_count"], plan["blocker"]) == ("erase", 1, 1, "")
    assert api.post(delete_url(customer)).status_code == 200

    customer.refresh_from_db()
    assert customer.name == ERASED_NAME
    assert customer.phone_number == f"{ERASED_PHONE_PREFIX}{customer.pk}"
    assert customer.note == "" and customer.is_active is False
    assert not CounterpartyDebtLimit.objects.filter(counterparty=customer).exists()
    sale.refresh_from_db()
    payment.refresh_from_db()
    assert sale.counterparty_id == customer.pk and payment.counterparty_id == customer.pk
    assert sale.total_amount == Decimal("20000.00") and payment.amount == Decimal("20000.00")

    # Not in any list, not even the archive; the number is free again.
    for params in ({"page": 1}, {"page": 1, "active": "false"}, {"page": 1, "active": "all"},
                   {"page": 1, "active": "all", "search": "ochirilgan"}):
        assert api.get(CUSTOMERS, params).data["results"] == []
    assert api.get(CUSTOMERS, {"page": 1}).data["summary"]["archived_count"] == 0
    assert api.post(CUSTOMERS, {"name": "Yangi", "phone_number": "+998906660000"}, format="json").status_code == 201

    # The receipt keeps the name it was printed with.
    receipt = api.get(f"/api/v1/sales/{sale.pk}/").data
    assert receipt["counterparty_name"] == "Eski xaridor"

    # Gone for good: no restore, no edit, no second delete.
    assert api.patch(detail_url(customer), {"is_active": True}, format="json").status_code == 400
    assert api.patch(detail_url(customer), {"name": "Qaytdi"}, format="json").status_code == 400
    assert api.post(delete_url(customer)).status_code == 400
    log = AuditLog.objects.get(action=AuditAction.COUNTERPARTY_DELETE, target_id=str(customer.pk))
    assert log.changes["name"] == "Eski xaridor" and log.changes["mode"] == "erase"


@pytest.mark.parametrize("field", ["debt_balance_uzs", "debt_balance_usd"])
@pytest.mark.parametrize("amount", ["1500.00", "-1500.00"])
def test_open_debt_or_credit_blocks_delete(api, tenant, field, amount):
    customer = CounterpartyFactory(tenant=tenant, **{field: Decimal(amount)})
    assert "qarz yoki ortiqcha" in api.get(delete_url(customer)).data["blocker"]
    response = api.post(delete_url(customer))
    assert response.status_code == 400
    assert Counterparty.objects.get(pk=customer.pk).is_active is True


def test_an_open_b2b_invoice_blocks_delete(api, owner, tenant):
    customer = CounterpartyFactory(tenant=tenant)
    SaleFactory(tenant=tenant, counterparty=customer, sold_by=owner, status=Sale.STATUS_B2B_PENDING)
    assert api.post(delete_url(customer)).status_code == 400
    assert Counterparty.objects.get(pk=customer.pk).name == customer.name


def test_only_the_owner_or_deputy_deletes_for_good(tenant):
    customer = CounterpartyFactory(tenant=tenant)
    clerk = staff_with(tenant, "sales.manage_counterparty")
    clerk_api = client_for(clerk, tenant)
    assert clerk_api.get(delete_url(customer)).status_code == 403
    assert clerk_api.post(delete_url(customer)).status_code == 403
    # The same clerk may still archive (it can be undone).
    assert clerk_api.delete(detail_url(customer)).status_code == 200


def test_deputy_may_delete_for_good(owner, tenant):
    from apps.accounts.models import DeputyTerm, Employee

    deputy = staff_with(tenant, "sales.manage_counterparty")
    DeputyTerm.objects.create(
        tenant=tenant, employee=Employee.objects.get(user=deputy, tenant=tenant), user=deputy, owner=owner,
    )
    customer = CounterpartyFactory(tenant=tenant)
    assert client_for(deputy, tenant).post(delete_url(customer)).status_code == 200
    assert not Counterparty.objects.filter(pk=customer.pk).exists()


def test_other_shops_customers_are_not_found(api, tenant):
    stranger = CounterpartyFactory()
    assert api.get(delete_url(stranger)).status_code == 404
    assert api.post(delete_url(stranger)).status_code == 404
    assert Counterparty.objects.filter(pk=stranger.pk).exists()


def test_desktop_sends_delete_for_good_to_the_live_server():
    # Archive/restore/edit can wait in the desktop's offline queue; deleting for good
    # is never replayed from it (the desktop passes it to the live server).
    assert allowed("PATCH", "sales/counterparties/5/")
    assert allowed("DELETE", "sales/counterparties/5/")
    assert not allowed("POST", "sales/counterparties/5/delete/")


def test_payments_journal_shows_the_erased_name(api, owner, tenant):
    customer = CounterpartyFactory(tenant=tenant, name="Jurnaldagi")
    DebtPaymentFactory(counterparty=customer, recorded_by=owner)
    assert api.post(delete_url(customer)).status_code == 200
    assert DebtPayment.objects.get(counterparty=customer).counterparty.name == ERASED_NAME


# --- a new debtor without a sale -------------------------------------------------------


def test_a_new_customer_can_start_with_a_debt(api, owner, tenant):
    response = api.post(CUSTOMERS, {
        "name": "Daftardagi qarzdor", "phone_number": "+998907770000", "note": "eski daftar",
        "opening_debt_uzs": "150000", "opening_debt_usd": "20.50", "debt_due_date": "2026-12-31",
    }, format="json")
    assert response.status_code == 201, response.data
    assert response.data["debt_balance_uzs"] == "150000.00"
    assert response.data["debt_balance_usd"] == "20.50"
    customer = Counterparty.objects.get(pk=response.data["id"])
    rows = DebtPayment.objects.filter(counterparty=customer).order_by("currency")
    assert [(row.currency, row.amount, row.payment_type, row.is_correction) for row in rows] == [
        ("USD", Decimal("-20.50"), "none", True), ("UZS", Decimal("-150000.00"), "none", True),
    ]
    assert all("boshlang‘ich nasiya" in row.note and row.recorded_by_id == owner.pk for row in rows)
    assert not Sale.objects.filter(counterparty=customer).exists()
    # Not a cash receipt: no shift is tied to it; the customer is now a debtor.
    assert all(row.shift_id is None for row in rows)
    debtors = api.get(CUSTOMERS, {"page": 1, "balance_status": "debtors"}).data["results"]
    assert [row["name"] for row in debtors] == ["Daftardagi qarzdor"]
    # Archive and delete wait until the debt is paid.
    assert api.delete(detail_url(customer)).status_code == 400
    assert api.get(delete_url(customer)).data["blocker"]


def test_without_an_opening_debt_nothing_is_recorded(api, tenant):
    response = api.post(CUSTOMERS, {"name": "Oddiy", "phone_number": "+998907770001", "opening_debt_uzs": "0"}, format="json")
    assert response.status_code == 201
    assert response.data["debt_balance_uzs"] == "0.00"
    assert not DebtPayment.objects.filter(counterparty_id=response.data["id"]).exists()


def test_an_opening_debt_needs_the_debt_payment_right(tenant):
    clerk = staff_with(tenant, "sales.manage_counterparty")
    response = client_for(clerk, tenant).post(
        CUSTOMERS, {"name": "Qarzdor", "phone_number": "+998907770002", "opening_debt_uzs": "5000"}, format="json",
    )
    assert response.status_code == 403
    assert not Counterparty.objects.filter(phone_number="+998907770002").exists()
    collector = staff_with(tenant, "sales.manage_counterparty", "sales.record_debt_payment")
    response = client_for(collector, tenant).post(
        CUSTOMERS, {"name": "Qarzdor", "phone_number": "+998907770002", "opening_debt_uzs": "5000"}, format="json",
    )
    assert response.status_code == 201 and response.data["debt_balance_uzs"] == "5000.00"


@pytest.mark.parametrize("value", ["-1", "abc", "1.234"])
def test_a_bad_opening_debt_is_refused(api, tenant, value):
    response = api.post(CUSTOMERS, {"name": "X", "phone_number": "+998907770003", "opening_debt_uzs": value}, format="json")
    assert response.status_code == 400
    assert "opening_debt_uzs" in response.data
    assert not Counterparty.objects.filter(phone_number="+998907770003").exists()
