"""Xodimlar oyligi: the month's sheet, pay terms, bonuses and fines, advances and pay, the journal.

Pay is private: reading needs ``payroll.view_payroll`` or ``payroll.pay_salary``; giving pay
needs ``payroll.pay_salary``; bonuses, fines, worked days and closing need
``payroll.manage_payroll``; the terms, opening balances, corrections and reopening a month belong
to the owner and the deputy, and each person sees their own pay only (``payroll/me/``). The
platform admin sees none.
"""
from decimal import Decimal

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from api.mixins import OwnerStaffOnlyAPIView
from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.v1.exports import period_text
from apps.accounts.models import Employee
from apps.accounts.services import deputy_service
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import INTEGER_FORMAT, MAX_EXPORT_ROWS, MONEY_FORMAT, XLSX_MIME, excel_response
from apps.payroll.models import PayrollEntry, PayrollMonth, PayTerm
from apps.payroll.services import PayrollError, PayrollService
from apps.payroll.services.payroll_service import (
    balances,
    current_month,
    employee_name,
    employment_end,
    first_unclosed_month,
    last_closed_month,
    month_end,
    month_name,
    months_overview,
    parse_month,
    sheet,
    term_text,
)

from .serializers import (
    AdjustmentInputSerializer,
    CorrectionInputSerializer,
    EntryQuerySerializer,
    PaymentInputSerializer,
    ReopenInputSerializer,
    TermInputSerializer,
    WorkedDaysInputSerializer,
)

VIEW = "payroll.view_payroll"
MANAGE = "payroll.manage_payroll"
# Giving pay (advance or month pay, from the till too). Whoever gives pay reads the sheet.
PAY = "payroll.pay_salary"
READ = (VIEW, PAY)
CENT = Decimal("0.01")


def _money(value):
    return str((value or Decimal("0")).quantize(CENT))


def _error(exc):
    return Response(exc.errors, status=status.HTTP_400_BAD_REQUEST)


def _allowed(view, code):
    return PermissionService.has_permission(view.request.user, code, tenant=view.tenant, employee=view.employee)


def _owner_side(view):
    return deputy_service.acts_as_owner(view.request.user, view.tenant, view.employee)


def _require_owner_side(view):
    if not _owner_side(view):
        raise PermissionDenied("Buni faqat do‘kon egasi yoki o‘rinbosar qila oladi.")


def _employee(view, employee_id):
    return get_object_or_404(
        Employee.objects.select_related("user"), pk=employee_id, tenant=view.tenant, is_owner=False,
    )


def _month_param(request, field="month"):
    value = request.query_params.get(field)
    if not value:
        return current_month()
    try:
        return parse_month(value, field)
    except PayrollError as exc:
        raise ValidationError(exc.errors) from None


def month_key(first):
    return f"{first:%Y-%m}"


def render_line(line):
    if not line:
        return None
    return {
        "currency": line["currency"],
        "calendar_days": line["calendar_days"],
        "covered_days": line["covered_days"],
        "worked_days": line["worked_days"],
        "worked_days_counted": line["worked_days_counted"],
        "worked_days_typed": line["worked_days_typed"],
        "monthly_part": _money(line["monthly_part"]),
        "daily_part": _money(line["daily_part"]),
        "percent_base_amount": _money(line["percent_base_amount"]),
        "percent_part": _money(line["percent_part"]),
        "accrued": _money(line["accrued"]),
        "terms": line["terms"],
    }


MONEY_KEYS = ("opening", "accrued", "bonuses", "fines", "corrections", "advances", "payouts", "paid", "to_pay")


def render_row(row):
    data = {key: row[key] for key in ("employee_id", "name", "position", "is_active", "left_on", "currency")}
    data["line"] = render_line(row["line"])
    data.update({key: _money(row[key]) for key in MONEY_KEYS})
    return data


def render_sheet(view, first):
    built = sheet(view.tenant, first)
    payroll = PayrollMonth.objects.filter(tenant=view.tenant, month=first).select_related("closed_by").first()
    closed_by = payroll.closed_by if payroll and payroll.status == PayrollMonth.STATUS_CLOSED else None
    return {
        "month": month_key(first),
        "month_name": month_name(first),
        "status": built["status"],
        "closed_at": payroll.closed_at.isoformat() if closed_by and payroll.closed_at else None,
        "closed_by": deputy_service.acting_name(closed_by, view.tenant.pk, payroll.closed_at) if closed_by else None,
        "can_close_from": month_end(first).isoformat(),
        "rows": [render_row(row) for row in built["rows"]],
        "totals": {currency: {key: _money(value) for key, value in totals.items()} for currency, totals in built["totals"].items()},
    }


def render_term(term, locked_until=None):
    return {
        "id": term.pk,
        "employee_id": term.employee_id,
        "starts_on": term.starts_on.isoformat(),
        "currency": term.currency,
        "monthly_amount": _money(term.monthly_amount),
        "daily_rate": _money(term.daily_rate),
        "percent": str(term.percent),
        "percent_base": term.percent_base,
        "note": term.note,
        "text": term_text(term),
        "locked": bool(locked_until and term.starts_on <= locked_until),
        "created_at": term.created_at.isoformat() if term.created_at else None,
    }


def render_entry(entry, tenant):
    return {
        "id": entry.pk,
        "employee_id": entry.employee_id,
        "employee_name": employee_name(entry.employee),
        "month": month_key(entry.month),
        "month_name": month_name(entry.month),
        "kind": entry.kind,
        "kind_label": entry.get_kind_display(),
        "currency": entry.currency,
        "amount": _money(entry.amount),
        "method": entry.method,
        "method_label": entry.get_method_display() if entry.method else "",
        "note": entry.note,
        "from_till": entry.cash_expense_id is not None,
        "created_by": deputy_service.acting_name(entry.created_by, tenant.pk, entry.occurred_at),
        "occurred_at": entry.occurred_at.isoformat(),
    }


def _locked_until(tenant):
    latest = last_closed_month(tenant)
    return month_end(latest) if latest else None


def _current_term(terms, today):
    current = [term for term in terms if term.starts_on <= today]
    upcoming = [term for term in terms if term.starts_on > today]
    return (current[-1] if current else None), (upcoming[0] if upcoming else None)


class PayrollAPIView(OwnerStaffOnlyAPIView):
    pass


class PayrollSheetView(PayrollAPIView):
    """The month's sheet (``?month=YYYY-MM``, this month by default), the months list and the
    reader's rights."""

    permission_classes = [HasEmployeePermission]
    required_permission = READ

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        first = _month_param(request)
        if first > current_month():
            raise ValidationError({"month": "Kelgusi oyni ko‘rib bo‘lmaydi."})
        data = render_sheet(self, first)
        upcoming = first_unclosed_month(self.tenant)
        data.update({
            "months": [{"month": month_key(row["month"]), "month_name": month_name(row["month"]), "status": row["status"]}
                       for row in months_overview(self.tenant)],
            "next_to_close": month_key(upcoming) if upcoming else None,
            "today": timezone.localdate().isoformat(),
            "can_manage": _allowed(self, MANAGE),
            "owner_side": _owner_side(self),
            "can_pay": _allowed(self, PAY),
            "can_pay_cash": _allowed(self, PAY),
        })
        return Response(data)


class PayrollSheetExportView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = READ
    http_method_names = ["get", "head", "options"]

    @extend_schema(responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        first = _month_param(request)
        built = sheet(self.tenant, first)
        rows = []
        for row in built["rows"]:
            line = row["line"] or {}
            rows.append([
                row["name"], row["position"], row["currency"],
                "; ".join(part["text"] for part in line.get("terms", [])) or "—",
                line.get("worked_days"), line.get("monthly_part"), line.get("daily_part"),
                line.get("percent_base_amount"), line.get("percent_part"),
                row["accrued"], row["opening"], row["bonuses"], row["fines"], row["corrections"],
                row["advances"], row["payouts"], row["to_pay"],
                "Ishlamoqda" if row["is_active"] else "Ishdan ketgan",
            ])
        money_columns = [
            "Belgilangan qism", "Kunbay qism", "Foiz asosi", "Foiz qismi", "Hisoblandi", "O‘tgan oydan",
            "Bonus", "Jarima", "Tuzatish", "Avans", "Oylik to‘landi", "To‘lanadi",
        ]
        status_text = "Yopilgan" if built["status"] == PayrollMonth.STATUS_CLOSED else "Ochiq (hisob joriy holatda)"
        return excel_response(
            ["Xodim", "Lavozim", "Valyuta", "Oylik sharti", "Ishlagan kun", *money_columns, "Holat"],
            rows,
            f"ilbi-oylik-varaqasi-{first:%Y-%m}.xlsx",
            "Oylik varaqasi",
            formats={"Ishlagan kun": INTEGER_FORMAT, **dict.fromkeys(money_columns, MONEY_FORMAT)},
            widths={"Xodim": 28, "Lavozim": 16, "Oylik sharti": 34, "Ishlagan kun": 12, "Holat": 14,
                    **dict.fromkeys(money_columns, 16)},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": f"Oylik varaqasi: {month_name(first)}",
                "heading_details": [("Oy", month_name(first)), ("Holat", status_text)],
                "scope": "Oyda oylik sharti bor yoki do‘kon bilan hisob-kitobi yopilmagan xodimlar",
                "details": [("Oy", month_name(first)), ("Holat", status_text), ("Xodimlar soni", f"{len(rows)} ta")],
                "groups": [{
                    "title": "Jami · valyutalar bo‘yicha",
                    "key": 2,
                    "columns": {9: "Hisoblandi", 10: "O‘tgan oydan", 11: "Bonus", 12: "Jarima", 13: "Tuzatish",
                                14: "Avans", 15: "Oylik to‘landi", 16: "To‘lanadi"},
                }],
                "footer": [0],
            },
        )


class PayrollMonthCloseView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = MANAGE

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request, month):
        try:
            first = parse_month(month)
            PayrollService.close_month(self.tenant, first, actor=request.user, request=request)
        except PayrollError as exc:
            return _error(exc)
        return Response(render_sheet(self, first))


class PayrollMonthReopenView(PayrollAPIView):
    permission_classes = [IsOwnerOrDeputy]

    @extend_schema(request=ReopenInputSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request, month):
        serializer = ReopenInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            first = parse_month(month)
            PayrollService.reopen_month(
                self.tenant, first, actor=request.user, reason=serializer.validated_data["reason"], request=request,
            )
        except PayrollError as exc:
            return _error(exc)
        return Response(render_sheet(self, first))


class PayrollEmployeesView(PayrollAPIView):
    """The shop's staff with their term today, the next one and what the ledger owes them."""

    permission_classes = [HasEmployeePermission]
    required_permission = READ

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        today = timezone.localdate()
        owed = balances(self.tenant)
        terms = {}
        for term in PayTerm.objects.filter(tenant=self.tenant).order_by("employee_id", "starts_on"):
            terms.setdefault(term.employee_id, []).append(term)
        people = Employee.objects.filter(tenant=self.tenant, is_owner=False).filter(
            Q(is_active=True) | Q(pk__in=list(owed)) | Q(pk__in=list(terms))
        ).select_related("user")
        locked = _locked_until(self.tenant)
        rows = []
        for employee in people:
            current, upcoming = _current_term(terms.get(employee.pk, []), today)
            ended = employment_end(employee)
            rows.append({
                "employee_id": employee.pk,
                "name": employee_name(employee),
                "position": employee.position,
                "is_active": employee.is_active,
                "left_on": ended.isoformat() if ended else None,
                "term": render_term(current, locked) if current else None,
                "next_term": render_term(upcoming, locked) if upcoming else None,
                "balances": {currency: _money(value) for currency, value in owed.get(employee.pk, {}).items()},
            })
        rows.sort(key=lambda row: (not row["is_active"], row["name"].lower()))
        return Response({
            "results": rows,
            "owner_side": _owner_side(self),
            "can_manage": _allowed(self, MANAGE),
            "locked_until": locked.isoformat() if locked else None,
            "today": today.isoformat(),
        })


class PayrollEmployeeDetailView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = READ

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request, employee_id):
        employee = _employee(self, employee_id)
        locked = _locked_until(self.tenant)
        entries = (
            PayrollEntry.objects.filter(tenant=self.tenant, employee=employee)
            .select_related("employee__user", "created_by").order_by("-month", "-occurred_at", "-pk")[:500]
        )
        ended = employment_end(employee)
        return Response({
            "employee_id": employee.pk,
            "name": employee_name(employee),
            "position": employee.position,
            "is_active": employee.is_active,
            "left_on": ended.isoformat() if ended else None,
            "terms": [render_term(term, locked) for term in PayTerm.objects.filter(employee=employee).order_by("-starts_on")],
            "entries": [render_entry(entry, self.tenant) for entry in entries],
            "balances": {currency: _money(value) for currency, value in balances(self.tenant, [employee.pk]).get(employee.pk, {}).items()},
            "locked_until": locked.isoformat() if locked else None,
        })


class PayrollTermView(PayrollAPIView):
    permission_classes = [IsOwnerOrDeputy]

    @extend_schema(request=TermInputSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request, employee_id):
        employee = _employee(self, employee_id)
        serializer = TermInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            term = PayrollService.set_term(
                self.tenant, employee, actor=request.user, values=serializer.validated_data, request=request,
            )
        except PayrollError as exc:
            return _error(exc)
        return Response(render_term(term, _locked_until(self.tenant)), status=status.HTTP_201_CREATED)


class PayrollTermDeleteView(PayrollAPIView):
    permission_classes = [IsOwnerOrDeputy]

    @extend_schema(responses={204: None})
    def delete(self, request, term_id):
        term = get_object_or_404(PayTerm.objects.select_related("employee__user"), pk=term_id, tenant=self.tenant)
        try:
            PayrollService.delete_term(self.tenant, term, actor=request.user, request=request)
        except PayrollError as exc:
            return _error(exc)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PayrollWorkedDaysView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = MANAGE

    @extend_schema(request=WorkedDaysInputSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request, employee_id):
        employee = _employee(self, employee_id)
        serializer = WorkedDaysInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            PayrollService.set_worked_days(
                self.tenant, employee, actor=request.user, month=data["month"], days=data["days"],
                note=data["note"], request=request,
            )
        except PayrollError as exc:
            return _error(exc)
        return Response(render_sheet(self, data["month"]))


def _entry_response(view, entry):
    entry = PayrollEntry.objects.select_related("employee__user", "created_by").get(pk=entry.pk)
    data = render_entry(entry, view.tenant)
    data["balances"] = {
        currency: _money(value)
        for currency, value in balances(view.tenant, [entry.employee_id]).get(entry.employee_id, {}).items()
    }
    return Response(data, status=status.HTTP_201_CREATED)


class PayrollAdjustmentView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = MANAGE

    @extend_schema(request=AdjustmentInputSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request, employee_id):
        employee = _employee(self, employee_id)
        serializer = AdjustmentInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            entry = PayrollService.add_adjustment(self.tenant, employee, actor=request.user, request=request, **data)
        except PayrollError as exc:
            return _error(exc)
        return _entry_response(self, entry)


class PayrollPaymentView(PayrollAPIView):
    """Advance or month pay. Its own right: besides the owner, only the people given it pay staff,
    from the till too (the till row names the person)."""

    permission_classes = [HasEmployeePermission]
    required_permission = PAY

    @extend_schema(request=PaymentInputSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request, employee_id):
        employee = _employee(self, employee_id)
        serializer = PaymentInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            entry = PayrollService.pay(self.tenant, employee, actor=request.user, request=request, **data)
        except PayrollError as exc:
            return _error(exc)
        return _entry_response(self, entry)


class PayrollCorrectionView(PayrollAPIView):
    permission_classes = [IsOwnerOrDeputy]

    @extend_schema(request=CorrectionInputSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request, employee_id):
        employee = _employee(self, employee_id)
        serializer = CorrectionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            entry = PayrollService.correct(self.tenant, employee, actor=request.user, request=request, **data)
        except PayrollError as exc:
            return _error(exc)
        return _entry_response(self, entry)


def filtered_entries(view, params):
    query = EntryQuerySerializer(data=params)
    query.is_valid(raise_exception=True)
    data = query.validated_data
    rows = PayrollEntry.objects.filter(tenant=view.tenant).select_related("employee__user", "created_by")
    if data.get("date_from"):
        rows = rows.filter(occurred_at__date__gte=data["date_from"])
    if data.get("date_to"):
        rows = rows.filter(occurred_at__date__lte=data["date_to"])
    if data.get("employee"):
        rows = rows.filter(employee_id=data["employee"])
    kind = data.get("kind") or "all"
    if kind == "paid":
        rows = rows.filter(kind__in=PayrollEntry.PAID_KINDS)
    elif kind != "all":
        rows = rows.filter(kind=kind)
    return rows.order_by("-occurred_at", "-pk"), data


class PayrollEntriesView(PayrollAPIView):
    """The journal: every ledger row, newest first. ``?date_from&date_to&employee&kind&page``."""

    permission_classes = [HasEmployeePermission]
    required_permission = READ

    @extend_schema(parameters=[EntryQuerySerializer], responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        rows, _data = filtered_entries(self, request.query_params)
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(rows, request)
        return paginator.get_paginated_response([render_entry(entry, self.tenant) for entry in page])


class PayrollEntriesExportView(PayrollAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = READ
    http_method_names = ["get", "head", "options"]

    @extend_schema(responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        rows, data = filtered_entries(self, request.query_params)
        if rows.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport hajmi oshdi. Sana yoki filtrlarni toraytiring.")
        table = []
        for entry in rows.iterator(chunk_size=500):
            table.append([
                timezone.localtime(entry.occurred_at).replace(tzinfo=None),
                employee_name(entry.employee),
                month_name(entry.month),
                entry.get_kind_display(),
                entry.currency,
                entry.amount,
                entry.get_method_display() if entry.method else "",
                "Ha" if entry.cash_expense_id else "",
                entry.note,
                deputy_service.acting_name(entry.created_by, self.tenant.pk, entry.occurred_at),
            ])
        period = period_text(data.get("date_from"), data.get("date_to")) or "Boshidan bugungacha"
        details = [("Davr", period)]
        if data.get("employee"):
            person = Employee.objects.filter(tenant=self.tenant, pk=data["employee"]).select_related("user").first()
            details.append(("Xodim", employee_name(person) if person else "—"))
        kinds = dict(PayrollEntry.KIND_CHOICES) | {"paid": "Avans va oylik to‘lovlari"}
        if data.get("kind") and data["kind"] != "all":
            details.append(("Yozuv turi", kinds[data["kind"]]))
        details.append(("Yozuvlar soni", f"{len(table)} ta"))
        return excel_response(
            ["Vaqt", "Xodim", "Oy", "Turi", "Valyuta", "Summa", "To‘lov usuli", "Kassadan", "Izoh", "Kim yozdi"],
            table,
            "ilbi-oylik-tolovlari.xlsx",
            "Oylik to‘lovlari",
            formats={"Vaqt": "dd.mm.yyyy hh:mm", "Summa": MONEY_FORMAT},
            widths={"Vaqt": 17, "Xodim": 26, "Oy": 14, "Turi": 22, "Summa": 16, "To‘lov usuli": 16, "Kassadan": 10,
                    "Izoh": 34, "Kim yozdi": 28},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Xodimlar oyligi: yozuvlar jurnali",
                "heading_details": [("Davr", period)],
                "scope": "Joriy filtrlarga mos barcha yozuvlar",
                "details": details,
                "groups": [{"title": "Jami · valyutalar bo‘yicha", "key": 4, "columns": {5: "Summa"}}],
                "footer": [0],
            },
        )


class MyPayView(PayrollAPIView):
    """Mening oyligim: the reader's own terms, this month's sheet row and their ledger."""

    permission_classes = [IsAuthenticated]

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        employee = self.employee
        if employee is None or employee.tenant_id != self.tenant.pk:
            raise PermissionDenied("Bu do‘konda ishlamaysiz.")
        if employee.is_owner:
            return Response({"is_owner": True, "terms": [], "rows": [], "entries": [], "balances": {}})
        first = _month_param(request)
        if first > current_month():
            raise ValidationError({"month": "Kelgusi oyni ko‘rib bo‘lmaydi."})
        built = sheet(self.tenant, first, employee_ids=[employee.pk])
        entries = (
            PayrollEntry.objects.filter(tenant=self.tenant, employee=employee)
            .select_related("employee__user", "created_by").order_by("-month", "-occurred_at", "-pk")[:200]
        )
        return Response({
            "is_owner": False,
            "name": employee_name(employee),
            "month": month_key(first),
            "month_name": month_name(first),
            "status": built["status"],
            "terms": [render_term(term) for term in PayTerm.objects.filter(employee=employee).order_by("-starts_on")],
            "rows": [render_row(row) for row in built["rows"]],
            "entries": [render_entry(entry, self.tenant) for entry in entries],
            "balances": {currency: _money(value) for currency, value in balances(self.tenant, [employee.pk]).get(employee.pk, {}).items()},
            "months": [{"month": month_key(row["month"]), "month_name": month_name(row["month"]), "status": row["status"]}
                       for row in months_overview(self.tenant)],
        })
