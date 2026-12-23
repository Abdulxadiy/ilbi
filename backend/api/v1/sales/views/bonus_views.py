"""Bonus points (F-10): the shop's tiers, the customers' cards, and what the till asks.

``sales/bonus/rules/`` writes the tiers and ``sales/bonus/report/`` reads the customers,
both with "Bonus qoidalarini boshqarish" (``sales.manage_bonus``); the Excel file is for
the owner, like the other data lists. ``sales/bonus/customer/`` is what the till asks about
the customer in front of it (``sales.add_sale``); spending the points at the till needs
"Bonus ball bilan to‘lash" (``sales.use_bonus``), which the answer reports.

Balances live on the server only, so the desktop forwards every one of these routes live
(``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``) and rings up a bonus receipt live too.
"""

from decimal import Decimal, InvalidOperation

from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.query_params import day_range
from apps.accounts.services import deputy_service
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import MONEY_FORMAT, XLSX_MIME, excel_response
from apps.sales import bonus
from apps.sales.models import BonusRule, Counterparty
from apps.sales.services.bonus_service import BonusService, BonusServiceError
from apps.sales.services.counterparty_queries import PHONE_MIN_DIGITS, match_by_phone, phone_key
from apps.sales.services.pos_settings_service import pos_settings

from ._base import SalesAPIView

MAX_EXPORT_ROWS = 20000
# A cart total the till may ask about. Anything above this is not a receipt.
MAX_CART_TOTAL = Decimal("1000000000000.00")
CENT = Decimal("0.01")


def cart_total(params, key="chek"):
    """The cart's total from the query (None when not asked); ValueError when it does not read."""
    raw = params.get(key)
    if not raw:
        return None
    try:
        total = Decimal(raw)
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise ValueError from exc
    if not total.is_finite() or total < 0 or total > MAX_CART_TOTAL:
        raise ValueError
    return total.quantize(CENT)


def period_bounds(params):
    """The report's window as datetimes, from the shared ``dan``/``gacha`` day filters."""
    from datetime import datetime, time

    from django.utils import timezone

    date_from, date_to = day_range(params)
    zone = timezone.get_current_timezone()
    since = timezone.make_aware(datetime.combine(date_from, time.min), zone) if date_from else None
    until = timezone.make_aware(datetime.combine(date_to, time.max), zone) if date_to else None
    return since, until


class BonusRuleInputSerializer(serializers.Serializer):
    """A field left out of a PATCH stays as it is."""

    name = serializers.CharField(max_length=120)
    percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal("0.01"), max_value=Decimal("100"),
    )
    min_total = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), required=False, allow_null=True,
    )
    max_total = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), required=False, allow_null=True,
    )
    is_active = serializers.BooleanField(required=False)


class BonusRuleOutputSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()
    percent = serializers.DecimalField(max_digits=5, decimal_places=2)
    min_total = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    max_total = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    is_active = serializers.BooleanField()
    text = serializers.CharField()
    earned = serializers.DecimalField(max_digits=16, decimal_places=2)
    customers = serializers.IntegerField()
    created_at = serializers.DateTimeField()
    updated_at = serializers.DateTimeField()
    updated_by_name = serializers.CharField(allow_null=True)


class BonusCustomerRowSerializer(serializers.Serializer):
    counterparty = serializers.IntegerField()
    name = serializers.CharField()
    phone_number = serializers.CharField()
    balance = serializers.DecimalField(max_digits=14, decimal_places=2)
    earned = serializers.DecimalField(max_digits=16, decimal_places=2)
    spent = serializers.DecimalField(max_digits=16, decimal_places=2)
    period_earned = serializers.DecimalField(max_digits=16, decimal_places=2)
    period_spent = serializers.DecimalField(max_digits=16, decimal_places=2)
    updated_at = serializers.DateTimeField()


class BonusCorrectionSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)
    note = serializers.CharField(max_length=200)


def person_name(user):
    if user is None:
        return None
    full = " ".join(part for part in (user.first_name, user.last_name) if part).strip()
    return full or user.username or user.phone_number or None


def rule_rows(tenant, rows):
    from django.db.models import Count, Sum

    from apps.sales.models import BonusEntry

    rows = list(rows)
    stats = {
        row["rule_id"]: row
        for row in BonusEntry.objects.filter(
            tenant=tenant, rule_id__in=[row.pk for row in rows], kind=BonusEntry.KIND_ACCRUAL,
        ).order_by().values("rule_id").annotate(earned=Sum("amount"), customers=Count("counterparty_id", distinct=True))
    }
    return [
        {
            "id": row.pk, "name": row.name, "percent": row.percent, "min_total": row.min_total,
            "max_total": row.max_total, "is_active": row.is_active, "text": bonus.describe(row),
            "earned": bonus.money(stats.get(row.pk, {}).get("earned")),
            "customers": stats.get(row.pk, {}).get("customers") or 0,
            "created_at": row.created_at, "updated_at": row.updated_at,
            "updated_by_name": person_name(row.updated_by),
        }
        for row in rows
    ]


def _rules(tenant):
    return BonusRule.objects.filter(tenant=tenant).select_related("updated_by")


class BonusRuleListCreateView(SalesAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": bonus.MANAGE_PERMISSION, "POST": bonus.MANAGE_PERMISSION}

    @extend_schema(responses={200: BonusRuleOutputSerializer(many=True)})
    def get(self, request):
        rows = rule_rows(self.tenant, _rules(self.tenant)[:200])
        rows.sort(key=lambda row: (not row["is_active"], row["min_total"] or Decimal("0"), row["id"]))
        settings_row = pos_settings(self.tenant)
        return Response({
            "rules": BonusRuleOutputSerializer(rows, many=True).data,
            "max_spend_percent": str(settings_row.bonus_max_spend_percent),
            "can_manage": True,
        })

    @extend_schema(request=BonusRuleInputSerializer, responses={201: BonusRuleOutputSerializer})
    def post(self, request):
        serializer = BonusRuleInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            row = BonusService.create(self.tenant, actor=request.user, data=dict(serializer.validated_data))
        except BonusServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        out = rule_rows(self.tenant, [_rules(self.tenant).get(pk=row.pk)])[0]
        return Response(BonusRuleOutputSerializer(out).data, status=status.HTTP_201_CREATED)


class BonusRuleDetailView(SalesAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"PATCH": bonus.MANAGE_PERMISSION, "DELETE": bonus.MANAGE_PERMISSION}

    def _row(self, pk):
        return get_object_or_404(_rules(self.tenant), pk=pk)

    @extend_schema(request=BonusRuleInputSerializer, responses={200: BonusRuleOutputSerializer})
    def patch(self, request, pk):
        row = self._row(pk)
        serializer = BonusRuleInputSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            BonusService.update(row, actor=request.user, data=dict(serializer.validated_data))
        except BonusServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(BonusRuleOutputSerializer(rule_rows(self.tenant, [self._row(pk)])[0]).data)

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, pk):
        try:
            BonusService.delete(self._row(pk), actor=request.user)
        except BonusServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


class BonusSettingsSerializer(serializers.Serializer):
    bonus_max_spend_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal("0"), max_value=Decimal("100"),
    )


class BonusSettingsView(SalesAPIView):
    """How much of a receipt bonus points may cover."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"PATCH": bonus.MANAGE_PERMISSION}

    @extend_schema(request=BonusSettingsSerializer, responses={200: OpenApiTypes.OBJECT})
    def patch(self, request):
        from apps.sales.services.pos_settings_service import PosSettingsService

        serializer = BonusSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        row = PosSettingsService.update_settings(
            self.tenant, actor=request.user,
            bonus_max_spend_percent=serializer.validated_data["bonus_max_spend_percent"],
        )
        return Response({"max_spend_percent": str(row.bonus_max_spend_percent)})


REPORT_PARAMETERS = [
    OpenApiParameter("q", str, required=False, description="Mijoz nomi yoki telefoni"),
    OpenApiParameter("dan", str, required=False, description="Davr boshi (kun)"),
    OpenApiParameter("gacha", str, required=False, description="Davr oxiri (kun)"),
]


def report_payload(tenant, params):
    since, until = period_bounds(params)
    rows = bonus.report_rows(
        tenant, since=since, until=until, query=(params.get("q") or "").strip(), limit=MAX_EXPORT_ROWS,
    )
    return rows, bonus.report_totals(rows)


class BonusReportView(SalesAPIView):
    """Every customer with points: what they earned, what they used and what is left."""

    permission_classes = [HasEmployeePermission]
    required_permission = bonus.MANAGE_PERMISSION

    @extend_schema(parameters=REPORT_PARAMETERS, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        rows, totals = report_payload(self.tenant, request.query_params)
        return Response({
            "rows": BonusCustomerRowSerializer(rows, many=True).data,
            "totals": {key: str(value) if isinstance(value, Decimal) else value for key, value in totals.items()},
            # The Excel file is the owner's (and the deputy's), like the other data lists.
            "can_export": deputy_service.acts_as_owner(request.user, self.tenant, self.employee),
        })


class BonusReportExportView(SalesAPIView):
    """The same list as Excel (owner only, like the other data lists)."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = bonus.MANAGE_PERMISSION
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=REPORT_PARAMETERS, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        params = request.query_params
        rows, totals = report_payload(self.tenant, params)
        if len(rows) > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Filtrlarni toraytiring.")
        headers = [
            "Mijoz", "Telefon", "Davrda yig‘ildi", "Davrda ishlatildi", "Jami yig‘ildi", "Jami ishlatildi",
            "Qoldiq", "Oxirgi o‘zgarish",
        ]
        details = []
        if params.get("q"):
            details.append(("Qidiruv", params["q"].strip()))
        date_from, date_to = day_range(params)
        if date_from or date_to:
            first = f"{date_from:%d.%m.%Y}" if date_from else "boshidan"
            last = f"{date_to:%d.%m.%Y}" if date_to else "bugungacha"
            details.append(("Davr", f"{first} – {last}"))
        details.append(("Mijozlar", str(totals["customers"])))
        details.append(("Umumiy qoldiq", f"{totals['balance']}"))
        money = headers[2:7]
        return excel_response(
            headers,
            (
                [
                    row["name"], row["phone_number"], row["period_earned"], row["period_spent"],
                    row["earned"], row["spent"], row["balance"], row["updated_at"],
                ]
                for row in rows
            ),
            "ilbi-bonus-hisoboti.xlsx",
            "Bonus hisoboti",
            formats={"Telefon": "@", **dict.fromkeys(money, MONEY_FORMAT), "Oxirgi o‘zgarish": "dd.mm.yyyy hh:mm"},
            widths={"Mijoz": 30, "Telefon": 18, "Oxirgi o‘zgarish": 20, **dict.fromkeys(money, 18)},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Bonus hisoboti",
                "scope": "Ballari bor barcha mijozlar",
                "details": details,
            },
        )


class BonusCustomerView(SalesAPIView):
    """One customer's card: the balance now and every entry behind it; POST corrects it."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": (bonus.MANAGE_PERMISSION, "sales.add_sale"), "POST": bonus.MANAGE_PERMISSION}

    def _customer(self, pk):
        return get_object_or_404(Counterparty.objects.filter(tenant=self.tenant, target_tenant__isnull=True), pk=pk)

    @extend_schema(
        parameters=[OpenApiParameter("chek", str, required=False, description="Chek summasi: nechta ball ishlatiladi")],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request, pk):
        customer = self._customer(pk)
        try:
            total = cart_total(request.query_params)
        except ValueError:
            return Response({"detail": "Chek summasi noto‘g‘ri."}, status=status.HTTP_400_BAD_REQUEST)
        state = bonus.till_state(self.tenant, customer, total)
        state["can_use"] = PermissionService.has_permission(request.user, bonus.PERMISSION, tenant=self.tenant)
        if PermissionService.has_permission(request.user, bonus.MANAGE_PERMISSION, tenant=self.tenant):
            state["entries"] = bonus.statement(self.tenant, customer)
        return Response(state)

    @extend_schema(request=BonusCorrectionSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request, pk):
        customer = self._customer(pk)
        serializer = BonusCorrectionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            entry = BonusService.correct(
                customer, actor=request.user, amount=serializer.validated_data["amount"],
                note=serializer.validated_data["note"],
            )
        except BonusServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(
            {"balance": str(entry.balance_after), "amount": str(entry.amount)}, status=status.HTTP_201_CREATED,
        )


class PosBonusView(SalesAPIView):
    """What the till shows about bonus: the tiers, and the customer in front of it by phone."""

    permission_classes = [HasEmployeePermission]
    required_permission = "sales.add_sale"

    @extend_schema(
        parameters=[
            OpenApiParameter("telefon", str, required=False, description="Mijoz telefoni"),
            OpenApiParameter("mijoz", int, required=False, description="Mijoz ID"),
            OpenApiParameter("chek", str, required=False, description="Chek summasi"),
        ],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        params = request.query_params
        customer = None
        rows = Counterparty.objects.filter(tenant=self.tenant, is_active=True, target_tenant__isnull=True)
        if params.get("mijoz"):
            if not str(params["mijoz"]).isdecimal():
                return Response({"detail": "Mijoz raqami noto‘g‘ri."}, status=status.HTTP_400_BAD_REQUEST)
            customer = rows.filter(pk=params["mijoz"]).first()
        elif params.get("telefon"):
            if len(phone_key(params["telefon"])) < PHONE_MIN_DIGITS:
                return Response({"detail": "Telefon raqamini to‘liq kiriting."}, status=status.HTTP_400_BAD_REQUEST)
            customer = match_by_phone(rows, params["telefon"]).first()
        try:
            total = cart_total(params)
        except ValueError:
            return Response({"detail": "Chek summasi noto‘g‘ri."}, status=status.HTTP_400_BAD_REQUEST)
        state = bonus.till_state(self.tenant, customer, total)
        state["can_use"] = PermissionService.has_permission(request.user, bonus.PERMISSION, tenant=self.tenant)
        state["found"] = customer is not None
        return Response(state)
