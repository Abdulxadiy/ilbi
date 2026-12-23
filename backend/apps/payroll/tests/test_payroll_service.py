"""Staff pay: counting a month from terms, the ledger, closing in order, reopening, the till and reports."""
from datetime import time, timedelta
from decimal import Decimal as D
from uuid import uuid4

import pytest
from django.utils import timezone

from apps.analytics.services.daily_summary_service import DailySummaryService, counted_expenses
from apps.analytics.services.period_report_service import PeriodReportService
from apps.analytics.tests.test_daily_summary import goods, local, sell
from apps.cashbox.models import CashExpense, CashShift
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core.models import AuditLog
from apps.payroll.models import PayrollEntry, PayrollLine, PayrollMonth, PayTerm
from apps.payroll.services import PayrollError, PayrollService
from apps.payroll.services.payroll_service import (
    employee_name,
    count_line,
    first_unclosed_month,
    month_end,
    month_name,
    month_start,
    months_overview,
    sheet,
)
from apps.sales.models import Sale
from tests.factories import EmployeeFactory, StaffFactory

pytestmark = pytest.mark.django_db


def months_back(count):
    first = month_start(timezone.localdate())
    for _ in range(count):
        first = month_start(first - timedelta(days=1))
    return first


@pytest.fixture
def two_months():
    return months_back(2), months_back(1)


@pytest.fixture
def person(tenant):
    user = StaffFactory(first_name="Dilnoza", last_name="Karimova")
    return EmployeeFactory(user=user, tenant=tenant, position="Kassir")


def term(tenant, owner, employee, starts_on, **values):
    return PayrollService.set_term(tenant, employee, actor=owner, values={"starts_on": starts_on, **values})


def row_of(result, employee, currency="UZS"):
    return next(row for row in result["rows"] if row["employee_id"] == employee.pk and row["currency"] == currency)


def test_fixed_pay_is_split_by_the_days_a_term_covers(tenant, owner, person, two_months):
    first, _ = two_months
    days = month_end(first).day
    term(tenant, owner, person, first + timedelta(days=9), monthly_amount="3100000")
    line = row_of(sheet(tenant, first), person)["line"]
    covered = days - 9
    assert line["covered_days"] == covered
    assert line["monthly_part"] == (D("3100000") * covered / days).quantize(D("1"))
    assert line["accrued"] == line["monthly_part"]

    # The person left on the 20th: pay stops that day.
    person.fired_at = local(first + timedelta(days=19), time(18))
    person.is_active = False
    person.save(update_fields=["fired_at", "is_active"])
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["covered_days"] == 11
    assert line["monthly_part"] == (D("3100000") * 11 / days).quantize(D("1"))


def test_daily_rate_counts_days_worked_and_a_typed_number_wins(tenant, owner, person, two_months):
    first, _ = two_months
    term(tenant, owner, person, first, daily_rate="150000")
    milk = goods(tenant)
    for offset in (0, 0, 3, 7):
        sell(tenant, person.user, local(first + timedelta(days=offset), time(10 + offset % 5)), [(milk, "1", "10000", "8000")])
    shift = CashShift.objects.create(tenant=tenant, opened_by=person.user, closed_at=timezone.now())
    CashShift.objects.filter(pk=shift.pk).update(opened_at=local(first + timedelta(days=12), time(8)))
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["worked_days"] == 4 and not line["worked_days_typed"]
    assert line["daily_part"] == D("600000")

    PayrollService.set_worked_days(tenant, person, actor=owner, month=first, days=22, note="Tabel bo‘yicha")
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["worked_days"] == 22 and line["worked_days_typed"] and line["worked_days_counted"] == 4
    assert line["daily_part"] == D("3300000")

    PayrollService.set_worked_days(tenant, person, actor=owner, month=first, days=None)
    assert row_of(sheet(tenant, first), person)["line"]["worked_days"] == 4
    with pytest.raises(PayrollError):
        PayrollService.set_worked_days(tenant, person, actor=owner, month=first, days=40)


def test_typed_days_are_all_paid_when_the_rate_changed_late_in_the_month(tenant, owner, person, two_months):
    first, _ = two_months
    days = month_end(first).day
    change = days - 4  # the new rate covers the last five days
    term(tenant, owner, person, first, daily_rate="100000")
    term(tenant, owner, person, first + timedelta(days=change - 1), daily_rate="150000")
    milk = goods(tenant)
    sell(tenant, person.user, local(first, time(10)), [(milk, "1", "10000", "8000")])

    # 22 days from the timesheet: five at the new rate, the other seventeen at the old one.
    PayrollService.set_worked_days(tenant, person, actor=owner, month=first, days=22, note="Tabel bo‘yicha")
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["worked_days"] == 22
    assert line["daily_part"] == D("150000") * 5 + D("100000") * 17

    # Fewer than fit the latest term: the counted day stays at the old rate, the rest is new.
    PayrollService.set_worked_days(tenant, person, actor=owner, month=first, days=4, note="Tabel bo‘yicha")
    assert row_of(sheet(tenant, first), person)["line"]["daily_part"] == D("100000") + D("150000") * 3


def test_percent_of_own_sales_or_profit_in_the_terms_currency(tenant, owner, person, two_months):
    first, _ = two_months
    milk = goods(tenant)
    day = first + timedelta(days=4)
    sell(tenant, person.user, local(day, time(10)), [(milk, "2", "200000", "60000")])
    # One of three sold later came back: two stay sold (100 000 of 150 000, cost 2 × 30 000).
    sell(tenant, person.user, local(day, time(11)), [(milk, "3", "150000", "30000", None, "1")],
         status=Sale.STATUS_PARTIALLY_VOIDED)
    sell(tenant, owner, local(day, time(12)), [(milk, "1", "999000", "1")])  # someone else's sale
    sell(tenant, person.user, local(day, time(13)), [(goods(tenant, "USD", "Telefon"), "1", "100", "80")], currency="USD")

    term(tenant, owner, person, first, monthly_amount="1000000", percent="5")
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["percent_base_amount"] == D("300000.00")
    assert line["percent_part"] == D("15000")
    assert line["accrued"] == D("1015000")

    term(tenant, owner, person, first, monthly_amount="1000000", percent="10", percent_base="profit")
    line = row_of(sheet(tenant, first), person)["line"]
    assert line["percent_base_amount"] == D("120000.00")  # (200 000 − 2 × 60 000) + (100 000 − 2 × 30 000)
    assert line["percent_part"] == D("12000")


def test_a_new_term_mid_month_splits_the_month(tenant, owner, person, two_months):
    first, _ = two_months
    days = month_end(first).day
    term(tenant, owner, person, first, monthly_amount="3000000")
    term(tenant, owner, person, first + timedelta(days=15), monthly_amount="6000000")
    line = row_of(sheet(tenant, first), person)["line"]
    expected = (D("3000000") * 15 / days + D("6000000") * (days - 15) / days).quantize(D("1"))
    assert line["monthly_part"] == expected
    assert [part["from"] for part in line["terms"]] == [first.isoformat(), (first + timedelta(days=15)).isoformat()]
    # One month is counted in one currency: a currency changes only from a month's first day.
    with pytest.raises(PayrollError) as error:
        term(tenant, owner, person, first + timedelta(days=20), monthly_amount="300", currency="USD")
    assert "currency" in error.value.errors


def test_bonus_fine_advance_and_payout_make_what_is_left_to_pay(tenant, owner, person, two_months):
    first, _ = two_months
    term(tenant, owner, person, first, monthly_amount="3000000")
    PayrollService.add_adjustment(tenant, person, actor=owner, kind="bonus", amount="200000", currency="UZS", month=first)
    PayrollService.add_adjustment(tenant, person, actor=owner, kind="fine", amount="50000", currency="UZS",
                                  month=first, note="Kechikdi")
    with pytest.raises(PayrollError):  # a fine needs its reason
        PayrollService.add_adjustment(tenant, person, actor=owner, kind="fine", amount="1", currency="UZS", month=first)
    advance = PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1000000", currency="UZS",
                                 method="cash", month=first)
    PayrollService.pay(tenant, person, actor=owner, kind="payout", amount="500000", currency="UZS",
                       method="card", month=first)
    row = row_of(sheet(tenant, first), person)
    assert (row["accrued"], row["bonuses"], row["fines"], row["paid"]) == (D("3000000"), D("200000"), D("50000"), D("1500000"))
    assert row["to_pay"] == D("1650000")

    # Cash left the till as an expense of its own kind that names the person, so the shift
    # report shows who was given how much.
    expense = advance.cash_expense
    assert expense.category == "Ish haqi" and expense.amount == D("1000000") and expense.shift_id
    assert expense.note.startswith(f"{employee_name(person)} · Avans · ")
    assert CashExpense.objects.filter(tenant=tenant).count() == 1
    assert AuditLog.objects.filter(tenant=tenant, action="payroll_payment").count() == 2


def test_the_shift_report_says_who_was_paid_how_much(tenant, owner, person, two_months):
    first, _ = two_months
    PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="750000", currency="UZS",
                       method="cash", month=first, note="Bayramga")
    status = CashboxService.get_current_shift_status(tenant)
    [row] = status["expenses"]
    assert row["category"] == "Ish haqi"
    assert row["note"] == f"{employee_name(person)} · Avans · {month_name(first)} | Bayramga"
    report = CashboxService.close_shift(tenant=tenant, user=owner, actual_cash_uzs=D("0"), actual_cash_usd=D("0"))
    for text in (CashboxService.format_daily_telegram_report(report), CashboxService.format_daily_report_message(report)):
        assert "Ish haqi" in text and employee_name(person) in text and "750,000.00" in text


def test_cash_pay_needs_an_open_shift(tenant, owner, person, two_months):
    first, _ = two_months
    CashShift.objects.filter(tenant=tenant).update(closed_at=timezone.now())
    with pytest.raises(PayrollError) as error:
        PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1000", currency="UZS",
                           method="cash", month=first)
    assert "method" in error.value.errors
    assert not PayrollEntry.objects.exists()


def test_a_retried_form_writes_once(tenant, owner, person, two_months):
    first, _ = two_months
    key = uuid4()
    one = PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1000", currency="UZS",
                             method="cash", month=first, request_key=key)
    two = PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1000", currency="UZS",
                             method="cash", month=first, request_key=key)
    assert one.pk == two.pk
    assert PayrollEntry.objects.count() == CashExpense.objects.count() == 1


def test_months_close_in_order_and_carry_the_balance(tenant, owner, person, two_months):
    first, second = two_months
    term(tenant, owner, person, first, monthly_amount="3000000")
    PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1000000", currency="UZS",
                       method="card", month=first)
    with pytest.raises(PayrollError) as error:
        PayrollService.close_month(tenant, second, actor=owner)
    assert "yoping" in error.value.errors["month"]
    with pytest.raises(PayrollError):  # the current month is not over yet (unless today is its last day)
        if timezone.localdate() != month_end(month_start(timezone.localdate())):
            PayrollService.close_month(tenant, month_start(timezone.localdate()), actor=owner)
        else:
            raise PayrollError("last day")

    PayrollService.close_month(tenant, first, actor=owner)
    assert PayrollMonth.objects.get(tenant=tenant, month=first).status == "closed"
    accrual = PayrollEntry.objects.get(employee=person, month=first, kind="accrual")
    assert accrual.amount == D("3000000")
    assert PayrollLine.objects.get(employee=person, payroll__month=first).accrued == D("3000000")
    closed = row_of(sheet(tenant, first), person)
    assert closed["accrued"] == D("3000000") and closed["to_pay"] == D("2000000")

    # A closed month takes no bonus or fine, but its pay can still be paid out.
    with pytest.raises(PayrollError):
        PayrollService.add_adjustment(tenant, person, actor=owner, kind="bonus", amount="1", currency="UZS", month=first)
    with pytest.raises(PayrollError):
        PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="1", currency="UZS", method="card", month=first)
    PayrollService.pay(tenant, person, actor=owner, kind="payout", amount="2000000", currency="UZS",
                       method="bank", month=first)
    assert row_of(sheet(tenant, first), person)["to_pay"] == D("0")

    nxt = row_of(sheet(tenant, second), person)
    assert nxt["opening"] == D("0") and nxt["accrued"] == D("3000000")
    # A term cannot start inside a closed month.
    with pytest.raises(PayrollError):
        term(tenant, owner, person, first + timedelta(days=3), monthly_amount="1")
    assert first_unclosed_month(tenant) == second
    statuses = {row["month"]: row["status"] for row in months_overview(tenant)}
    assert statuses[first] == "closed" and statuses[second] == "open"


def test_reopening_reverses_the_months_pay(tenant, owner, person, two_months):
    first, second = two_months
    term(tenant, owner, person, first, monthly_amount="3000000")
    PayrollService.close_month(tenant, first, actor=owner)
    PayrollService.close_month(tenant, second, actor=owner)
    with pytest.raises(PayrollError):  # only the latest closed month
        PayrollService.reopen_month(tenant, first, actor=owner, reason="Xato")
    PayrollService.reopen_month(tenant, second, actor=owner, reason="Bonus unutilgan")
    assert sum(e.amount for e in PayrollEntry.objects.filter(month=second, kind="accrual")) == 0
    assert not PayrollLine.objects.filter(payroll__month=second).exists()
    PayrollService.add_adjustment(tenant, person, actor=owner, kind="bonus", amount="100000", currency="UZS", month=second)
    PayrollService.close_month(tenant, second, actor=owner)
    row = row_of(sheet(tenant, second), person)
    assert row["opening"] == D("3000000") and row["accrued"] == D("3000000") and row["to_pay"] == D("6100000")
    assert AuditLog.objects.filter(tenant=tenant, action="payroll_reopen").count() == 1


def test_owner_and_strangers_have_no_pay(tenant, owner, two_months):
    first, _ = two_months
    own = owner.employments.get(tenant=tenant)
    with pytest.raises(PayrollError):
        term(tenant, owner, own, first, monthly_amount="1")
    stranger = EmployeeFactory()
    with pytest.raises(PayrollError):
        term(tenant, owner, stranger, first, monthly_amount="1")


def test_people_who_left_and_are_square_drop_off_the_sheet(tenant, owner, person, two_months):
    first, second = two_months
    term(tenant, owner, person, first, monthly_amount="3000000")
    person.fired_at = local(month_end(first), time(18))
    person.is_active = False
    person.save(update_fields=["fired_at", "is_active"])
    PayrollService.close_month(tenant, first, actor=owner)
    # Still owed: stays on next month's sheet.
    assert row_of(sheet(tenant, second), person)["to_pay"] == D("3000000")
    PayrollService.pay(tenant, person, actor=owner, kind="payout", amount="3000000", currency="UZS",
                       method="card", month=first)
    assert not [row for row in sheet(tenant, second)["rows"] if row["employee_id"] == person.pk]


def test_reports_count_pay_once(tenant, owner, person):
    today = timezone.localdate()
    term(tenant, owner, person, month_start(today), monthly_amount="3000000")
    CashExpenseRow = CashExpense.objects
    from apps.cashbox.services.cashbox_service import CashboxService

    CashboxService.record_expense(tenant=tenant, user=owner, amount=D("40000"), category="Ijara")
    PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="500000", currency="UZS",
                       method="cash", month=month_start(today))
    PayrollService.pay(tenant, person, actor=owner, kind="advance", amount="300000", currency="UZS",
                       method="card", month=month_start(today))
    assert CashExpenseRow.filter(tenant=tenant).count() == 2
    assert counted_expenses(tenant, "UZS", today, today).count() == 1
    totals = DailySummaryService.build(tenant=tenant, start=today, end=today)["totals"]
    assert totals["expenses"] == D("40000") and totals["salaries"] == D("800000")
    assert totals["net_profit"] == totals["gross_profit"] - D("840000")
    report = PeriodReportService.build(tenant=tenant, start=today, end=today)
    rows = {row["key"]: row for section in report["overview"] for row in section["rows"]}
    assert rows["salaries"]["value"] == D("800000")
    assert "Ish haqi" in rows["net_profit"]["note"]
    assert [kind["category"] for kind in report["expense_kinds"]] == ["Ijara"]


def test_count_line_without_terms_is_empty(tenant, person, two_months):
    first, _ = two_months
    line = count_line(tenant, person, [], first, worked_dates=set())
    assert line["accrued"] == 0 and line["terms"] == []


def test_deleting_a_term_is_refused_once_its_month_is_closed(tenant, owner, person, two_months):
    first, second = two_months
    old = term(tenant, owner, person, first, monthly_amount="1000000")
    later = term(tenant, owner, person, second, monthly_amount="2000000")
    PayrollService.close_month(tenant, first, actor=owner)
    with pytest.raises(PayrollError):
        PayrollService.delete_term(tenant, old, actor=owner)
    PayrollService.delete_term(tenant, later, actor=owner)
    assert list(PayTerm.objects.filter(employee=person).values_list("starts_on", flat=True)) == [first]
