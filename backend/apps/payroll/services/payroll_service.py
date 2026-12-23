"""Staff pay: terms, the month's sheet, closing, payments and the ledger (see ``apps.payroll.models``).

A month's pay for one person is counted from their terms:

* the fixed monthly sum, split by the calendar days each term covers in the month (a term
  that starts on the 10th, or an employment that ends on the 20th, pays only those days);
* the daily rate times the days worked: the days the person sold, opened a shift or closed
  one, unless a manager typed the number in;
* the percent of the person's own sales (returns taken off) or of the gross profit on them,
  in the term's currency.

While a month is open the sheet counts this live. Closing the month writes each person's pay
into the ledger as one row and keeps how it was counted; from then on the month's money comes
from the ledger only. Months close in order, so the balance carried into a month is complete.
"""
from calendar import monthrange
from collections import defaultdict
from datetime import datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db import transaction
from django.db.models import Min, Q, Sum
from django.db.models.functions import TruncDate
from django.utils import timezone

from apps.accounts.models import Employee
from apps.accounts.services.deputy_service import person_name
from apps.analytics.services.daily_summary_service import counted_lines, line_profit, line_sales, period_bounds
from apps.cashbox.models import CashShift, DailyCashReport
from apps.cashbox.services.cashbox_service import CashboxService, CashboxServiceError
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.payroll.models import PayrollEntry, PayrollLine, PayrollMonth, PayrollWorkedDays, PayTerm
from apps.sales.models import Sale
from apps.tenants.models import Tenant

CURRENCIES = ("UZS", "USD")
ZERO = Decimal("0.00")
CENT = Decimal("0.01")
MAX_AMOUNT = Decimal("999999999999.99")
CASH_EXPENSE_CATEGORY = "Ish haqi"
MONTHS = (
    "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
    "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
)
KIND_LABELS = dict(PayrollEntry.KIND_CHOICES)
METHODS = {choice for choice, _label in PayrollEntry.METHOD_CHOICES}


class PayrollError(Exception):
    def __init__(self, errors):
        self.errors = errors if isinstance(errors, dict) else {"detail": str(errors)}
        super().__init__(str(self.errors))


# --- small helpers -----------------------------------------------------------


def month_start(day):
    return day.replace(day=1)


def month_end(first):
    return first.replace(day=monthrange(first.year, first.month)[1])


def next_month(first):
    return month_end(first) + timedelta(days=1)


def month_name(first):
    return f"{MONTHS[first.month - 1]} {first.year}"


def parse_month(value, field="month"):
    """``2026-12`` (or any ISO day in it) -> the month's first day."""
    text = str(value or "").strip()
    try:
        if len(text) == 7:
            return datetime.strptime(text, "%Y-%m").date()
        return month_start(datetime.strptime(text, "%Y-%m-%d").date())
    except ValueError:
        raise PayrollError({field: "Oyni YYYY-MM ko‘rinishida yuboring."}) from None


def current_month():
    return month_start(timezone.localdate())


def money(value, field="amount", *, signed=False, allow_zero=False):
    try:
        raw = Decimal(str(value).strip())
    except (InvalidOperation, TypeError, ValueError):
        raise PayrollError({field: "Summani raqam bilan kiriting."}) from None
    if not raw.is_finite():
        raise PayrollError({field: "Summani raqam bilan kiriting."})
    if abs(raw) > MAX_AMOUNT:
        raise PayrollError({field: "Summa juda katta."})
    amount = raw.quantize(CENT)
    if amount != raw:
        raise PayrollError({field: "Summada ko‘pi bilan 2 ta kasr raqam bo‘lsin."})
    if amount < 0 and not signed:
        raise PayrollError({field: "Summa manfiy bo‘lmasin."})
    if amount == 0 and not allow_zero:
        raise PayrollError({field: "Summa noldan farq qilsin." if signed else "Summa musbat bo‘lsin."})
    return amount


def round_pay(value, currency):
    """So‘m pay is counted in whole so‘m, dollars in cents."""
    step = Decimal("1") if currency == "UZS" else CENT
    return Decimal(value).quantize(step, rounding=ROUND_HALF_UP).quantize(CENT)


def clean_note(note, *, required=False, label="Izoh"):
    note = (note or "").strip()
    if len(note) > 2000:
        raise PayrollError({"note": f"{label} 2000 belgidan oshmasin."})
    if required and len(note) < 3:
        raise PayrollError({"note": "Sababini yozing (kamida 3 ta belgi)."})
    return note


def employee_name(employee):
    return person_name(employee.user) or f"Xodim #{employee.pk}"


def _local_day(moment):
    return timezone.localtime(moment).date() if moment else None


def employment_end(employee):
    """The last local day the person worked here, or None while they still do."""
    return _local_day(employee.fired_at) if employee.fired_at else None


def _lock(tenant):
    Tenant.objects.select_for_update().get(pk=tenant.pk)


def _replayed(tenant, employee, request_key, kinds):
    """The row a retried form already wrote, or None for a new request."""
    if not request_key:
        return None
    entry = PayrollEntry.objects.filter(tenant=tenant, request_key=request_key).first()
    if entry is not None and (entry.employee_id != employee.pk or entry.kind not in kinds):
        raise PayrollError({"detail": "Bu so‘rov kaliti boshqa yozuvda ishlatilgan. Sahifani yangilang."})
    return entry


def _payroll_employee(tenant, employee):
    if employee.tenant_id != tenant.pk:
        raise PayrollError({"employee": "Xodim bu do‘konda ishlamaydi."})
    if employee.is_owner:
        raise PayrollError({"employee": "Do‘kon egasiga oylik yozilmaydi."})
    return employee


# --- closed months -----------------------------------------------------------


def closed_months(tenant):
    return set(
        PayrollMonth.objects.filter(tenant=tenant, status=PayrollMonth.STATUS_CLOSED).values_list("month", flat=True)
    )


def last_closed_month(tenant):
    return (
        PayrollMonth.objects.filter(tenant=tenant, status=PayrollMonth.STATUS_CLOSED)
        .order_by("-month").values_list("month", flat=True).first()
    )


def first_month(tenant):
    """The first month the shop's payroll counts: its earliest term or ledger row."""
    days = [
        PayTerm.objects.filter(tenant=tenant).aggregate(first=Min("starts_on"))["first"],
        PayrollEntry.objects.filter(tenant=tenant).aggregate(first=Min("month"))["first"],
    ]
    days = [day for day in days if day]
    return month_start(min(days)) if days else None


def is_closed(tenant, month):
    return PayrollMonth.objects.filter(tenant=tenant, month=month, status=PayrollMonth.STATUS_CLOSED).exists()


def _require_open(tenant, month, what="Bu yozuv"):
    if is_closed(tenant, month):
        raise PayrollError({"month": f"{month_name(month)} yopilgan. {what} ochiq oyga yoziladi."})
    if month > current_month():
        raise PayrollError({"month": "Kelgusi oyga yozib bo‘lmaydi."})


# --- counting one month ------------------------------------------------------


def _segments(terms, first, last, end_day):
    """[(term, start, end)] for the days each term covers in the month, up to ``end_day``."""
    result = []
    for index, term in enumerate(terms):
        start = max(term.starts_on, first)
        following = terms[index + 1].starts_on if index + 1 < len(terms) else None
        end = min(end_day, following - timedelta(days=1)) if following else end_day
        if start <= end and start <= last:
            result.append((term, start, min(end, last)))
    return result


def _worked_dates(tenant, user_ids, first, last):
    """{user_id: set(local days)} the people sold, opened a shift or closed one."""
    since, until = period_bounds(first, last)
    tz = timezone.get_current_timezone()
    found = defaultdict(set)
    sources = (
        (Sale.objects.filter(tenant=tenant, sold_by_id__in=user_ids, created_at__range=(since, until)),
         "sold_by_id", "created_at"),
        (CashShift.objects.filter(tenant=tenant, opened_by_id__in=user_ids, opened_at__range=(since, until)),
         "opened_by_id", "opened_at"),
        (DailyCashReport.objects.filter(tenant=tenant, closed_by_id__in=user_ids, closed_at__range=(since, until)),
         "closed_by_id", "closed_at"),
    )
    for rows, person, moment in sources:
        for user_id, day in rows.order_by().values_list(person, TruncDate(moment, tzinfo=tz)).distinct():
            found[user_id].add(day)
    return found


def _percent_base(tenant, user_id, currency, start, end):
    since, until = period_bounds(start, end)
    totals = counted_lines(tenant, currency, since, until).filter(sale__sold_by_id=user_id).aggregate(
        sales=Sum(line_sales()), profit=Sum(line_profit()),
    )
    return {"sales": totals["sales"] or ZERO, "profit": totals["profit"] or ZERO}


def term_text(term):
    parts = []
    if term.monthly_amount:
        parts.append(f"oyiga {term.monthly_amount:,.0f}".replace(",", " "))
    if term.daily_rate:
        parts.append(f"kuniga {term.daily_rate:,.0f}".replace(",", " "))
    if term.percent:
        base = "savdodan" if term.percent_base == PayTerm.BASE_SALES else "yalpi foydadan"
        parts.append(f"{term.percent.normalize():f}% {base}")
    return (", ".join(parts) + f" {term.currency}") if parts else "Oylik to‘xtatilgan"


def _paid_days(segments, worked_dates, typed_days):
    """{term id: days its daily rate pays}.

    Without a typed total each term pays the days worked under it. A typed total goes to the
    latest daily term while earlier ones keep their counted days; what does not fit in the
    latest term's own days goes back to the earlier ones, so no typed day is left unpaid."""
    daily = [(term.pk, (end - start).days + 1, sum(1 for day in worked_dates if start <= day <= end))
             for term, start, end in segments if term.daily_rate]
    if typed_days is None or not daily:
        return {pk: counted for pk, _days, counted in daily}
    result, left = {}, typed_days
    for pk, days, counted in daily[:-1]:
        result[pk] = min(counted, days, left)
        left -= result[pk]
    result[daily[-1][0]] = 0
    for pk, days, _counted in reversed(daily):
        more = min(days - result[pk], left)
        result[pk] += more
        left -= more
    return result


def count_line(tenant, employee, terms, first, *, worked_dates=None, typed_days=None):
    """One person's pay for the month, counted from their terms (see the module doc)."""
    last = month_end(first)
    ended = employment_end(employee)
    end_day = min(last, ended) if ended else last
    segments = _segments(terms, first, last, end_day) if (not ended or ended >= first) else []
    currency = segments[-1][0].currency if segments else (terms[-1].currency if terms else "UZS")
    if worked_dates is None:
        worked_dates = _worked_dates(tenant, [employee.user_id], first, last).get(employee.user_id, set())
    worked_dates = {day for day in worked_dates if first <= day <= end_day}

    monthly = daily = percent = base_total = Decimal("0")
    covered = 0
    calendar_days = last.day
    paid_days = _paid_days(segments, worked_dates, typed_days)
    for term, start, end in segments:
        days = (end - start).days + 1
        if term.monthly_amount:
            covered += days
            monthly += term.monthly_amount * days / calendar_days
        if term.daily_rate:
            daily += term.daily_rate * paid_days[term.pk]
        if term.percent:
            base = _percent_base(tenant, employee.user_id, term.currency, start, end)[term.percent_base]
            base_total += base
            percent += base * term.percent / 100
    monthly, daily = round_pay(monthly, currency), round_pay(daily, currency)
    percent = round_pay(max(percent, Decimal("0")), currency)
    worked = typed_days if typed_days is not None else len(worked_dates)
    return {
        "currency": currency,
        "calendar_days": calendar_days,
        "covered_days": covered,
        "worked_days": worked,
        "worked_days_counted": len(worked_dates),
        "worked_days_typed": typed_days is not None,
        "monthly_part": monthly,
        "daily_part": daily,
        "percent_base_amount": base_total.quantize(CENT),
        "percent_part": percent,
        "accrued": monthly + daily + percent,
        "terms": [
            {
                "id": term.pk, "starts_on": term.starts_on.isoformat(), "from": start.isoformat(),
                "to": end.isoformat(), "text": term_text(term),
            }
            for term, start, end in segments
        ],
    }


def _terms_by_employee(tenant, last):
    grouped = defaultdict(list)
    for term in PayTerm.objects.filter(tenant=tenant, starts_on__lte=last).order_by("employee_id", "starts_on", "pk"):
        grouped[term.employee_id].append(term)
    return grouped


def _empty_money():
    return {
        "opening": ZERO, "accrued_booked": ZERO, "bonuses": ZERO, "fines": ZERO,
        "corrections": ZERO, "paid": ZERO, "advances": ZERO, "payouts": ZERO,
    }


def _ledger_money(tenant, first, employee_ids=None):
    """{(employee_id, currency): month money} from the ledger, for the month starting ``first``."""
    rows = PayrollEntry.objects.filter(tenant=tenant, month__lte=first)
    if employee_ids is not None:
        rows = rows.filter(employee_id__in=list(employee_ids))
    result = defaultdict(_empty_money)
    for row in rows.values("employee_id", "currency", "kind").annotate(
        before=Sum("amount", filter=Q(month__lt=first)), within=Sum("amount", filter=Q(month=first)),
    ).order_by():
        entry = result[(row["employee_id"], row["currency"])]
        entry["opening"] += row["before"] or ZERO
        within = row["within"] or ZERO
        kind = row["kind"]
        if kind == PayrollEntry.KIND_ACCRUAL:
            entry["accrued_booked"] += within
        elif kind == PayrollEntry.KIND_BONUS:
            entry["bonuses"] += within
        elif kind == PayrollEntry.KIND_FINE:
            entry["fines"] -= within
        elif kind in PayrollEntry.PAID_KINDS:
            entry["paid"] -= within
            entry["advances" if kind == PayrollEntry.KIND_ADVANCE else "payouts"] -= within
        else:
            entry["corrections"] += within
    return result


def sheet(tenant, first, *, employee_ids=None):
    """The month's payroll sheet: one row per person and currency, and totals per currency."""
    last = month_end(first)
    closed = is_closed(tenant, first)
    terms = _terms_by_employee(tenant, last)
    ledger = _ledger_money(tenant, first, employee_ids)
    wanted = set(terms) | {employee_id for employee_id, _currency in ledger}
    if employee_ids is not None:
        wanted &= set(employee_ids)
    employees = {
        row.pk: row
        for row in Employee.objects.filter(tenant=tenant, pk__in=wanted, is_owner=False).select_related("user")
    }
    # People who left before the month and are square with the shop drop off the sheet.
    keep = {}
    for employee in employees.values():
        ended = employment_end(employee)
        working = not ended or ended >= first
        owes = any(
            any(value for value in money_row.values())
            for (employee_id, _currency), money_row in ledger.items() if employee_id == employee.pk
        )
        if working and terms.get(employee.pk) or owes:
            keep[employee.pk] = employee
    lines = {}
    if closed:
        for line in PayrollLine.objects.filter(payroll__tenant=tenant, payroll__month=first, employee_id__in=keep):
            lines[(line.employee_id, line.currency)] = {
                "currency": line.currency, "calendar_days": line.calendar_days, "covered_days": line.covered_days,
                "worked_days": line.worked_days, "worked_days_counted": line.worked_days,
                "worked_days_typed": line.worked_days_typed, "monthly_part": line.monthly_part,
                "daily_part": line.daily_part, "percent_base_amount": line.percent_base_amount,
                "percent_part": line.percent_part, "accrued": line.accrued, "terms": line.terms,
            }
    else:
        typed = dict(
            PayrollWorkedDays.objects.filter(tenant=tenant, month=first, employee_id__in=keep)
            .values_list("employee_id", "days")
        )
        dates = _worked_dates(tenant, [employee.user_id for employee in keep.values()], first, last)
        for employee in keep.values():
            if not terms.get(employee.pk):
                continue
            line = count_line(
                tenant, employee, terms[employee.pk], first,
                worked_dates=dates.get(employee.user_id, set()), typed_days=typed.get(employee.pk),
            )
            lines[(employee.pk, line["currency"])] = line

    rows = []
    for key in sorted(set(lines) | {key for key in ledger if key[0] in keep}):
        employee = keep[key[0]]
        line = lines.get(key)
        cash = ledger.get(key) or _empty_money()
        accrued = cash["accrued_booked"] if closed else cash["accrued_booked"] + (line["accrued"] if line else ZERO)
        to_pay = cash["opening"] + accrued + cash["bonuses"] - cash["fines"] + cash["corrections"] - cash["paid"]
        if not line and not any(cash.values()):
            continue
        ended = employment_end(employee)
        rows.append({
            "employee_id": employee.pk,
            "name": employee_name(employee),
            "position": employee.position,
            "is_active": employee.is_active,
            "left_on": ended.isoformat() if ended else None,
            "currency": key[1],
            "line": line,
            "opening": cash["opening"],
            "accrued": accrued,
            "bonuses": cash["bonuses"],
            "fines": cash["fines"],
            "corrections": cash["corrections"],
            "advances": cash["advances"],
            "payouts": cash["payouts"],
            "paid": cash["paid"],
            "to_pay": to_pay,
        })
    rows.sort(key=lambda row: (row["name"].lower(), row["currency"]))
    totals = defaultdict(lambda: defaultdict(lambda: ZERO))
    for row in rows:
        for key in ("opening", "accrued", "bonuses", "fines", "corrections", "paid", "to_pay"):
            totals[row["currency"]][key] += row[key]
    return {
        "month": first,
        "status": PayrollMonth.STATUS_CLOSED if closed else PayrollMonth.STATUS_OPEN,
        "rows": rows,
        "totals": {currency: dict(values) for currency, values in totals.items()},
    }


def balances(tenant, employee_ids=None):
    """{employee_id: {currency: Decimal}} from the ledger alone (closed months, payments)."""
    rows = PayrollEntry.objects.filter(tenant=tenant)
    if employee_ids is not None:
        rows = rows.filter(employee_id__in=list(employee_ids))
    result = defaultdict(dict)
    for row in rows.values("employee_id", "currency").annotate(total=Sum("amount")).order_by():
        if row["total"]:
            result[row["employee_id"]][row["currency"]] = row["total"]
    return result


# --- writes ------------------------------------------------------------------


def _audit(action, *, actor, tenant, target, target_id, changes, description, request=None):
    AuditService.log(
        action=action, actor=actor, tenant=tenant, target_model=target, target_id=str(target_id),
        changes=changes, description=description, request=request,
    )


class PayrollService:
    @staticmethod
    @transaction.atomic
    def set_term(tenant, employee, *, actor, values, request=None):
        """Add a term from a day, or replace the term that starts that day."""
        _lock(tenant)
        _payroll_employee(tenant, employee)
        starts_on = values["starts_on"]
        currency = values.get("currency") or "UZS"
        if currency not in CURRENCIES:
            raise PayrollError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        monthly = money(values.get("monthly_amount") or 0, "monthly_amount", allow_zero=True)
        daily = money(values.get("daily_rate") or 0, "daily_rate", allow_zero=True)
        try:
            percent = Decimal(str(values.get("percent") or 0)).quantize(CENT)
        except InvalidOperation:
            raise PayrollError({"percent": "Foizni raqam bilan kiriting."}) from None
        if percent < 0 or percent > 100:
            raise PayrollError({"percent": "Foiz 0 dan 100 gacha bo‘lsin."})
        base = values.get("percent_base") or PayTerm.BASE_SALES
        if base not in (PayTerm.BASE_SALES, PayTerm.BASE_PROFIT):
            raise PayrollError({"percent_base": "Foiz savdodan yoki yalpi foydadan olinadi."})
        note = clean_note(values.get("note"))
        if len(note) > 500:
            raise PayrollError({"note": "Izoh 500 belgidan oshmasin."})
        latest = last_closed_month(tenant)
        if latest and starts_on <= month_end(latest):
            raise PayrollError({
                "starts_on": f"{month_name(latest)} va undan oldingi oylar yopilgan. Shart {month_name(next_month(latest))}dan boshlansin."
            })
        if starts_on > month_end(current_month()) + timedelta(days=366):
            raise PayrollError({"starts_on": "Sana bir yildan uzoq bo‘lmasin."})
        others = list(PayTerm.objects.filter(employee=employee).exclude(starts_on=starts_on).order_by("starts_on"))
        before = [term for term in others if term.starts_on < starts_on]
        after = [term for term in others if term.starts_on > starts_on]
        # One month is counted in one currency: a currency may change only from a month's first day.
        neighbours = ([before[-1]] if before else []) + ([after[0]] if after else [])
        for term in neighbours:
            if term.currency != currency:
                if term.starts_on < starts_on and starts_on.day != 1 or term.starts_on > starts_on and term.starts_on.day != 1:
                    raise PayrollError({"currency": "Valyutani faqat oyning 1-kunidan almashtirish mumkin."})
        existing = PayTerm.objects.filter(employee=employee, starts_on=starts_on).first()
        previous = term_text(existing) if existing else (term_text(before[-1]) if before else "")
        if existing:
            for field, value in (
                ("currency", currency), ("monthly_amount", monthly), ("daily_rate", daily),
                ("percent", percent), ("percent_base", base), ("note", note),
            ):
                setattr(existing, field, value)
            existing.created_by = actor
            existing.save()
            term = existing
        else:
            term = PayTerm.objects.create(
                tenant=tenant, employee=employee, starts_on=starts_on, currency=currency, monthly_amount=monthly,
                daily_rate=daily, percent=percent, percent_base=base, note=note, created_by=actor,
            )
        name = employee_name(employee)
        _audit(
            AuditAction.PAY_TERM_CHANGE, actor=actor, tenant=tenant, target="PayTerm", target_id=term.pk,
            changes={"employee": name, "starts_on": starts_on.isoformat(), "before": previous, "after": term_text(term)},
            description=f"Oylik sharti: {name}, {starts_on:%d.%m.%Y} dan {term_text(term)}", request=request,
        )
        return term

    @staticmethod
    @transaction.atomic
    def delete_term(tenant, term, *, actor, request=None):
        _lock(tenant)
        if term.tenant_id != tenant.pk:
            raise PayrollError({"detail": "Shart topilmadi."})
        latest = last_closed_month(tenant)
        if latest and term.starts_on <= month_end(latest):
            raise PayrollError({"detail": "Bu shart yopilgan oyda ishlatilgan, uni o‘chirib bo‘lmaydi. Yangi sanadan yangi shart qo‘shing."})
        name = employee_name(term.employee)
        text, starts_on, pk = term_text(term), term.starts_on, term.pk
        term.delete()
        _audit(
            AuditAction.PAY_TERM_CHANGE, actor=actor, tenant=tenant, target="PayTerm", target_id=pk,
            changes={"employee": name, "starts_on": starts_on.isoformat(), "before": text, "after": "o‘chirildi"},
            description=f"Oylik sharti o‘chirildi: {name}, {starts_on:%d.%m.%Y} ({text})", request=request,
        )

    @staticmethod
    @transaction.atomic
    def set_worked_days(tenant, employee, *, actor, month, days, note="", request=None):
        """Type in the days worked for an open month; ``days=None`` goes back to the counted days."""
        _lock(tenant)
        _payroll_employee(tenant, employee)
        _require_open(tenant, month, "Ishlagan kunlar")
        note = clean_note(note)[:500]
        name = employee_name(employee)
        if days is None:
            PayrollWorkedDays.objects.filter(employee=employee, month=month).delete()
            text = "hisoblangan kunlar"
        else:
            if days < 0 or days > month_end(month).day:
                raise PayrollError({"days": f"Kunlar 0 dan {month_end(month).day} gacha bo‘lsin."})
            PayrollWorkedDays.objects.update_or_create(
                tenant=tenant, employee=employee, month=month,
                defaults={"days": days, "note": note, "set_by": actor},
            )
            text = f"{days} kun"
        _audit(
            AuditAction.PAYROLL_DAYS, actor=actor, tenant=tenant, target="Employee", target_id=employee.pk,
            changes={"employee": name, "month": month.isoformat(), "days": days, "note": note},
            description=f"Ishlagan kunlar: {name}, {month_name(month)} — {text}", request=request,
        )

    @staticmethod
    @transaction.atomic
    def add_adjustment(tenant, employee, *, actor, kind, amount, currency, month, note="", request=None, request_key=None):
        """A bonus (+) or a fine / deduction (−) for an open month."""
        _lock(tenant)
        _payroll_employee(tenant, employee)
        replay = _replayed(tenant, employee, request_key, (PayrollEntry.KIND_BONUS, PayrollEntry.KIND_FINE))
        if replay is not None:
            return replay
        if kind not in (PayrollEntry.KIND_BONUS, PayrollEntry.KIND_FINE):
            raise PayrollError({"kind": "Bonus yoki jarimani tanlang."})
        if currency not in CURRENCIES:
            raise PayrollError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        amount = money(amount)
        note = clean_note(note, required=kind == PayrollEntry.KIND_FINE)
        _require_open(tenant, month, "Bonus va jarima")
        entry = PayrollEntry.objects.create(
            tenant=tenant, employee=employee, month=month, kind=kind, currency=currency,
            amount=amount if kind == PayrollEntry.KIND_BONUS else -amount, note=note, created_by=actor,
            request_key=request_key,
        )
        name = employee_name(employee)
        _audit(
            AuditAction.PAYROLL_ENTRY, actor=actor, tenant=tenant, target="PayrollEntry", target_id=entry.pk,
            changes={"employee": name, "kind": kind, "amount": str(amount), "currency": currency,
                     "month": month.isoformat(), "note": note},
            description=f"{KIND_LABELS[kind]}: {name}, {amount} {currency} ({month_name(month)})", request=request,
        )
        return entry

    @staticmethod
    @transaction.atomic
    def pay(tenant, employee, *, actor, kind, amount, currency, method, month, note="", request=None, request_key=None):
        """Money given to the person: an advance against an open month, or the pay of any month.

        Cash comes out of the open till shift as an expense (category "Ish haqi") that names
        the person, so the Z-report and the drawer agree and the shift report shows who was
        given how much (owner, 2026-12-19).
        """
        _lock(tenant)
        _payroll_employee(tenant, employee)
        replay = _replayed(tenant, employee, request_key, PayrollEntry.PAID_KINDS)
        if replay is not None:
            return replay
        if kind not in PayrollEntry.PAID_KINDS:
            raise PayrollError({"kind": "Avans yoki oylik to‘lovini tanlang."})
        if currency not in CURRENCIES:
            raise PayrollError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        if method not in METHODS:
            raise PayrollError({"method": "To‘lov usulini tanlang."})
        amount = money(amount)
        note = clean_note(note)
        if month > current_month():
            raise PayrollError({"month": "Kelgusi oy uchun pul berib bo‘lmaydi."})
        if kind == PayrollEntry.KIND_ADVANCE:
            _require_open(tenant, month, "Avans")
        expense = None
        if method == PayrollEntry.METHOD_CASH:
            label = "Avans" if kind == PayrollEntry.KIND_ADVANCE else "Oylik"
            try:
                expense = CashboxService.record_expense(
                    tenant=tenant, user=actor, amount=amount, currency=currency, category=CASH_EXPENSE_CATEGORY,
                    note=f"{employee_name(employee)} · {label} · {month_name(month)}" + (f" | {note}" if note else ""),
                )
            except CashboxServiceError as exc:
                raise PayrollError({"method": str(exc)}) from None
        entry = PayrollEntry.objects.create(
            tenant=tenant, employee=employee, month=month, kind=kind, currency=currency, amount=-amount,
            method=method, cash_expense=expense, note=note, created_by=actor, request_key=request_key,
        )
        name = employee_name(employee)
        _audit(
            AuditAction.PAYROLL_PAYMENT, actor=actor, tenant=tenant, target="PayrollEntry", target_id=entry.pk,
            changes={"employee": name, "kind": kind, "amount": str(amount), "currency": currency, "method": method,
                     "month": month.isoformat(), "note": note},
            description=(
                f"{KIND_LABELS[kind]}: {name}, {amount} {currency} ({entry.get_method_display()}, {month_name(month)})"
            ),
            request=request,
        )
        return entry

    @staticmethod
    @transaction.atomic
    def correct(tenant, employee, *, actor, kind, amount, currency, month, note, request=None, request_key=None):
        """An opening balance or a correction, signed, with a reason (owner or deputy only)."""
        _lock(tenant)
        _payroll_employee(tenant, employee)
        replay = _replayed(tenant, employee, request_key, (PayrollEntry.KIND_OPENING, PayrollEntry.KIND_CORRECTION))
        if replay is not None:
            return replay
        if kind not in (PayrollEntry.KIND_OPENING, PayrollEntry.KIND_CORRECTION):
            raise PayrollError({"kind": "Boshlang‘ich qoldiq yoki tuzatishni tanlang."})
        if currency not in CURRENCIES:
            raise PayrollError({"currency": "Valyuta UZS yoki USD bo‘lsin."})
        amount = money(amount, signed=True)
        note = clean_note(note, required=True)
        _require_open(tenant, month, "Tuzatish")
        entry = PayrollEntry.objects.create(
            tenant=tenant, employee=employee, month=month, kind=kind, currency=currency, amount=amount,
            note=note, created_by=actor, request_key=request_key,
        )
        name = employee_name(employee)
        _audit(
            AuditAction.PAYROLL_CORRECTION, actor=actor, tenant=tenant, target="PayrollEntry", target_id=entry.pk,
            changes={"employee": name, "kind": kind, "amount": str(amount), "currency": currency,
                     "month": month.isoformat(), "note": note},
            description=f"{KIND_LABELS[kind]}: {name}, {amount} {currency} ({month_name(month)})", request=request,
        )
        return entry

    @staticmethod
    @transaction.atomic
    def close_month(tenant, month, *, actor, request=None):
        """Write each person's pay for the month into the ledger and keep how it was counted."""
        _lock(tenant)
        today = timezone.localdate()
        last = month_end(month)
        if today < last:
            raise PayrollError({"month": f"{month_name(month)}ni oyning oxirgi kunidan ({last:%d.%m.%Y}) boshlab yopish mumkin."})
        payroll, _created = PayrollMonth.objects.select_for_update().get_or_create(tenant=tenant, month=month)
        if payroll.status == PayrollMonth.STATUS_CLOSED:
            raise PayrollError({"month": f"{month_name(month)} allaqachon yopilgan."})
        start = first_month(tenant)
        done = closed_months(tenant)
        cursor = start
        while cursor and cursor < month:
            if cursor not in done:
                raise PayrollError({"month": f"Avval {month_name(cursor)}ni yoping: oylar tartib bilan yopiladi."})
            cursor = next_month(cursor)
        result = sheet(tenant, month)
        now = timezone.now()
        entries, snapshots = [], []
        for row in result["rows"]:
            line = row["line"]
            if not line:
                continue
            snapshots.append(PayrollLine(
                tenant=tenant, payroll=payroll, employee_id=row["employee_id"], currency=line["currency"],
                calendar_days=line["calendar_days"], covered_days=line["covered_days"],
                worked_days=line["worked_days"], worked_days_typed=line["worked_days_typed"],
                monthly_part=line["monthly_part"], daily_part=line["daily_part"],
                percent_base_amount=line["percent_base_amount"], percent_part=line["percent_part"],
                accrued=line["accrued"], terms=line["terms"],
            ))
            if line["accrued"]:
                entries.append(PayrollEntry(
                    tenant=tenant, employee_id=row["employee_id"], month=month, kind=PayrollEntry.KIND_ACCRUAL,
                    currency=line["currency"], amount=line["accrued"], created_by=actor, occurred_at=now,
                ))
        PayrollLine.objects.bulk_create(snapshots)
        PayrollEntry.objects.bulk_create(entries)
        payroll.status = PayrollMonth.STATUS_CLOSED
        payroll.closed_at = now
        payroll.closed_by = actor
        payroll.save(update_fields=["status", "closed_at", "closed_by"])
        totals = {currency: str(values["accrued"]) for currency, values in result["totals"].items()}
        _audit(
            AuditAction.PAYROLL_CLOSE, actor=actor, tenant=tenant, target="PayrollMonth", target_id=payroll.pk,
            changes={"month": month.isoformat(), "people": len(snapshots), "accrued": totals},
            description=f"Oylik varaqasi yopildi: {month_name(month)}, {len(snapshots)} xodim", request=request,
        )
        return payroll

    @staticmethod
    @transaction.atomic
    def reopen_month(tenant, month, *, actor, reason, request=None):
        """Open the latest closed month again: its pay rows are reversed, its counting is dropped."""
        _lock(tenant)
        reason = clean_note(reason, required=True)
        payroll = PayrollMonth.objects.select_for_update().filter(tenant=tenant, month=month).first()
        if payroll is None or payroll.status != PayrollMonth.STATUS_CLOSED:
            raise PayrollError({"month": f"{month_name(month)} yopilmagan."})
        if last_closed_month(tenant) != month:
            raise PayrollError({"month": "Faqat oxirgi yopilgan oyni qayta ochish mumkin."})
        now = timezone.now()
        reversals = [
            PayrollEntry(
                tenant=tenant, employee_id=row["employee_id"], month=month, kind=PayrollEntry.KIND_ACCRUAL,
                currency=row["currency"], amount=-row["total"], note=f"Oy qayta ochildi: {reason}",
                created_by=actor, occurred_at=now,
            )
            for row in PayrollEntry.objects.filter(tenant=tenant, month=month, kind=PayrollEntry.KIND_ACCRUAL)
            .values("employee_id", "currency").annotate(total=Sum("amount")).order_by()
            if row["total"]
        ]
        PayrollEntry.objects.bulk_create(reversals)
        payroll.lines.all().delete()
        payroll.status = PayrollMonth.STATUS_OPEN
        payroll.closed_at = None
        payroll.closed_by = None
        payroll.save(update_fields=["status", "closed_at", "closed_by"])
        _audit(
            AuditAction.PAYROLL_REOPEN, actor=actor, tenant=tenant, target="PayrollMonth", target_id=payroll.pk,
            changes={"month": month.isoformat(), "reason": reason},
            description=f"Oylik varaqasi qayta ochildi: {month_name(month)} — {reason}", request=request,
        )
        return payroll


def months_overview(tenant, count=12):
    """The latest months with their status, newest first, back to the payroll's first month."""
    now = current_month()
    start = first_month(tenant)
    lowest = min(start, now) if start else now
    done = closed_months(tenant)
    result = []
    cursor = now
    while len(result) < count and cursor >= lowest:
        result.append({"month": cursor, "status": "closed" if cursor in done else "open"})
        cursor = month_start(cursor - timedelta(days=1))
    return result


def first_unclosed_month(tenant):
    """The month the shop should close next, or None when every month so far is closed."""
    start = first_month(tenant)
    if start is None:
        return None
    done = closed_months(tenant)
    cursor = start
    while cursor <= current_month():
        if cursor not in done:
            return cursor
        cursor = next_month(cursor)
    return None
