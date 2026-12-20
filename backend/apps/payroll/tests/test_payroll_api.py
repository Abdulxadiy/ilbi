"""Xodimlar oyligi over HTTP: who may see and do what, the screen's data, Excel, "Mening oyligim",
the desktop and deleting an account that has pay records."""
import io
from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone
from openpyxl import load_workbook

from apps.accounts.services.account_admin import preview
from apps.analytics.tests.test_daily_summary import client_for, staff_with
from apps.cashbox.models import CashExpense
from apps.desktop_sync.middleware import LIVE_ONLY_PREFIXES
from apps.payroll.models import PayrollEntry, PayTerm
from apps.payroll.services import PayrollService
from apps.payroll.services.payroll_service import month_start
from tests.excel import table
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

BASE = "/api/v1/payroll/"


def past_month():
    return month_start(month_start(timezone.localdate()) - timedelta(days=1))


@pytest.fixture
def person(tenant):
    return EmployeeFactory(user=StaffFactory(first_name="Dilnoza", last_name="Karimova"), tenant=tenant, position="Kassir")


@pytest.fixture
def other(tenant):
    return EmployeeFactory(user=StaffFactory(first_name="Sardor", last_name="Aliyev"), tenant=tenant, position="Sotuvchi")


def test_owner_runs_a_month_end_to_end(tenant, owner, person):
    client = client_for(owner, tenant)
    first = past_month()
    response = client.post(f"{BASE}employees/{person.pk}/terms/", {
        "starts_on": first.isoformat(), "monthly_amount": "3000000", "percent": "2.5",
    }, format="json")
    assert response.status_code == 201, response.data
    assert response.data["text"] == "oyiga 3 000 000, 2.5% savdodan UZS"

    response = client.post(f"{BASE}employees/{person.pk}/payments/", {
        "kind": "advance", "amount": "1000000", "method": "cash", "month": f"{first:%Y-%m}", "request_key": str(uuid4()),
    }, format="json")
    assert response.status_code == 201, response.data
    assert response.data["from_till"] and response.data["balances"] == {"UZS": "-1000000.00"}

    response = client.get(f"{BASE}sheet/", {"month": f"{first:%Y-%m}"})
    assert response.status_code == 200
    body = response.json()
    row = body["rows"][0]
    assert (row["name"], row["accrued"], row["paid"], row["to_pay"]) == ("Dilnoza Karimova", "3000000.00", "1000000.00", "2000000.00")
    assert body["status"] == "open" and body["can_manage"] and body["owner_side"]
    assert {"month": f"{first:%Y-%m}", "month_name": body["month_name"], "status": "open"} in body["months"]

    response = client.post(f"{BASE}months/{first:%Y-%m}/close/")
    assert response.status_code == 200, response.data
    assert response.data["status"] == "closed" and response.data["closed_by"]
    response = client.post(f"{BASE}months/{first:%Y-%m}/reopen/", {"reason": "Bonus yozilmagan"}, format="json")
    assert response.status_code == 200 and response.data["status"] == "open"

    detail = client.get(f"{BASE}employees/{person.pk}/").json()
    assert [term["starts_on"] for term in detail["terms"]] == [first.isoformat()]
    assert {entry["kind"] for entry in detail["entries"]} == {"advance", "accrual"}


def test_staff_rights_follow_their_permissions(tenant, owner, person):
    first = past_month()
    PayTerm.objects.create(tenant=tenant, employee=person, starts_on=first, monthly_amount=1000, created_by=owner)
    nobody = client_for(staff_with(tenant), tenant)
    assert nobody.get(f"{BASE}sheet/").status_code == 403
    assert nobody.get(f"{BASE}employees/").status_code == 403

    viewer = client_for(staff_with(tenant, "payroll.view_payroll"), tenant)
    assert viewer.get(f"{BASE}sheet/", {"month": f"{first:%Y-%m}"}).status_code == 200
    payment = {"kind": "payout", "amount": "100", "method": "card", "month": f"{first:%Y-%m}"}
    assert viewer.post(f"{BASE}employees/{person.pk}/payments/", payment, format="json").status_code == 403

    manager = client_for(staff_with(tenant, "payroll.view_payroll", "payroll.manage_payroll"), tenant)
    # Giving pay is a right of its own: counting the month does not include it.
    assert manager.post(f"{BASE}employees/{person.pk}/payments/", payment, format="json").status_code == 403
    bonus = {"kind": "bonus", "amount": "5", "month": f"{first:%Y-%m}"}
    assert manager.post(f"{BASE}employees/{person.pk}/adjustments/", bonus, format="json").status_code == 201
    payer = client_for(staff_with(tenant, "payroll.pay_salary"), tenant)
    shown = payer.get(f"{BASE}sheet/", {"month": f"{first:%Y-%m}"})
    assert shown.status_code == 200 and shown.data["can_pay"] and not shown.data["can_manage"]
    assert payer.get(f"{BASE}employees/").status_code == 200
    assert payer.post(f"{BASE}employees/{person.pk}/payments/", payment, format="json").status_code == 201
    assert payer.post(f"{BASE}employees/{person.pk}/adjustments/", bonus, format="json").status_code == 403
    assert payer.post(f"{BASE}months/{first:%Y-%m}/close/", {}, format="json").status_code == 403
    # Terms, corrections and reopening belong to the owner side.
    term = {"starts_on": first.isoformat(), "monthly_amount": "9"}
    assert manager.post(f"{BASE}employees/{person.pk}/terms/", term, format="json").status_code == 403
    correction = {"kind": "opening", "amount": "5", "month": f"{first:%Y-%m}", "note": "Eski qarz"}
    assert manager.post(f"{BASE}employees/{person.pk}/corrections/", correction, format="json").status_code == 403
    assert manager.post(f"{BASE}months/{first:%Y-%m}/reopen/", {"reason": "x" * 5}, format="json").status_code == 403
    assert CashExpense.objects.filter(tenant=tenant).count() == 0


def test_another_shop_and_the_platform_admin_see_nothing(tenant, owner, person, platform_admin):
    stranger_shop = TenantFactory()
    stranger = EmployeeFactory(tenant=stranger_shop)
    client = client_for(owner, tenant)
    assert client.get(f"{BASE}employees/{stranger.pk}/").status_code == 404
    assert client.post(f"{BASE}employees/{stranger.pk}/payments/", {
        "kind": "payout", "amount": "1", "method": "card", "month": f"{past_month():%Y-%m}",
    }, format="json").status_code == 404
    own = owner.employments.get(tenant=tenant)
    assert client.get(f"{BASE}employees/{own.pk}/").status_code == 404
    assert client_for(platform_admin, tenant).get(f"{BASE}sheet/").status_code == 403


def test_each_person_sees_only_their_own_pay(tenant, owner, person, other):
    first = month_start(timezone.localdate())
    PayrollService.set_term(tenant, person, actor=owner, values={"starts_on": first, "monthly_amount": "3000000"})
    PayrollService.set_term(tenant, other, actor=owner, values={"starts_on": first, "monthly_amount": "9000000"})
    PayrollService.add_adjustment(tenant, person, actor=owner, kind="bonus", amount="100", currency="UZS", month=first)
    body = client_for(person.user, tenant).get(f"{BASE}me/").json()
    assert body["is_owner"] is False and body["name"] == "Dilnoza Karimova"
    assert [row["employee_id"] for row in body["rows"]] == [person.pk]
    assert [entry["kind"] for entry in body["entries"]] == ["bonus"]
    assert "9000000" not in str(body)
    assert client_for(owner, tenant).get(f"{BASE}me/").json()["is_owner"] is True


def test_excel_files_name_people_and_months(tenant, owner, person):
    first = past_month()
    PayrollService.set_term(tenant, person, actor=owner, values={"starts_on": first, "monthly_amount": "3000000"})
    PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="500000", currency="UZS", method="card", month=first)
    client = client_for(owner, tenant)
    response = client.get(f"{BASE}sheet/export/", {"month": f"{first:%Y-%m}"})
    assert response.status_code == 200
    header, rows = table(load_workbook(io.BytesIO(b"".join(response.streaming_content)
                                                     if hasattr(response, "streaming_content") else response.content))["Oylik varaqasi"])
    assert header[:3] == ("Xodim", "Lavozim", "Valyuta")
    assert rows[0][0] == "Dilnoza Karimova" and rows[0][header.index("To‘lanadi")] == 2500000

    response = client.get(f"{BASE}entries/export/", {"kind": "paid"})
    assert response.status_code == 200
    content = b"".join(response.streaming_content) if hasattr(response, "streaming_content") else response.content
    header, rows = table(load_workbook(io.BytesIO(content))["Oylik to‘lovlari"])
    assert rows[0][header.index("Xodim")] == "Dilnoza Karimova" and rows[0][header.index("Turi")] == "Avans"

    page = client.get(f"{BASE}entries/", {"employee": person.pk}).json()
    assert page["count"] == 1 and page["results"][0]["employee_name"] == "Dilnoza Karimova"


def test_the_desktop_forwards_payroll_live():
    assert "payroll/sheet/".startswith(LIVE_ONLY_PREFIXES)
    assert "payroll/employees/5/payments/".startswith(LIVE_ONLY_PREFIXES)


def test_an_account_with_pay_records_is_kept_as_a_stub(tenant, owner, person):
    first = past_month()
    PayrollService.set_term(tenant, person, actor=owner, values={"starts_on": first, "monthly_amount": "1"})
    info = preview(person.user)
    assert info["mode"] == "stub"
    assert info["footprint"].get("oylik sharti") == 1
    PayrollEntry.objects.all().delete()
