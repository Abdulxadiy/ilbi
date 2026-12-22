"""Nasiya daftari: every debt payment of the shop's customers in one list, and its Excel file.

The list and the file share one filter (search by customer name, phone or note; one customer;
payment kind; currency; payments or corrections only; the date_from–date_to Tashkent days of the
payment), so the file holds what the page shows, with names instead of ids and totals per currency.
"""

from django.db.models import Count, Q, Sum
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.query_params import day_range, positive_id
from api.v1.exports import export_details, person_name
from api.v1.sales.serializers import DebtPaymentOutputSerializer
from apps.core.spreadsheets import MAX_EXPORT_ROWS, MONEY_FORMAT, XLSX_MIME, excel_response
from apps.sales.models import DebtPayment

from ._base import SalesAPIView

PAYMENT_KINDS = {"cash": "Naqd", "card": "Karta", "none": "Hisob tuzatish"}
ENTRY_KINDS = {"payments": "Faqat to‘lovlar", "corrections": "Faqat tuzatishlar"}
CURRENCIES = ("UZS", "USD")


class DebtJournalQuerySerializer(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True, max_length=100,
                                   help_text="Customer name or phone, or words of the note.")
    counterparty_id = serializers.IntegerField(required=False, min_value=1)
    payment_type = serializers.ChoiceField(choices=list(PAYMENT_KINDS), required=False, allow_blank=True)
    currency = serializers.ChoiceField(choices=list(CURRENCIES), required=False, allow_blank=True)
    kind = serializers.ChoiceField(choices=list(ENTRY_KINDS), required=False, allow_blank=True,
                                   help_text="payments: money taken at the till; corrections: owner adjustments.")
    date_from = serializers.DateField(required=False, help_text="First Tashkent day of the payments (YYYY-MM-DD).")
    date_to = serializers.DateField(required=False, help_text="Last Tashkent day of the payments (YYYY-MM-DD).")


class DebtJournalRowSerializer(DebtPaymentOutputSerializer):
    counterparty_name = serializers.CharField(source="counterparty.name", read_only=True)
    counterparty_phone = serializers.CharField(source="counterparty.phone_number", read_only=True)

    class Meta(DebtPaymentOutputSerializer.Meta):
        fields = [*DebtPaymentOutputSerializer.Meta.fields, "counterparty_name", "counterparty_phone"]
        read_only_fields = fields


def filtered_debt_payments(tenant, params):
    """The shop's debt payments as filtered on the journal page (and in its Excel file), newest first."""
    payments = DebtPayment.objects.filter(counterparty__tenant=tenant).select_related(
        "counterparty", "recorded_by", "branch", "tenant",
    )
    search = (params.get("search") or "").strip()
    if search:
        payments = payments.filter(
            Q(counterparty__name__icontains=search)
            | Q(counterparty__phone_number__icontains=search)
            | Q(counterparty__phone_number_2__icontains=search)
            | Q(note__icontains=search)
        )
    counterparty_id = positive_id(params.get("counterparty_id"), "counterparty_id")
    if counterparty_id:
        payments = payments.filter(counterparty_id=counterparty_id)
    if params.get("payment_type") in PAYMENT_KINDS:
        payments = payments.filter(payment_type=params["payment_type"])
    if params.get("currency") in CURRENCIES:
        payments = payments.filter(currency=params["currency"])
    if params.get("kind") == "payments":
        payments = payments.filter(is_correction=False)
    elif params.get("kind") == "corrections":
        payments = payments.filter(is_correction=True)
    date_from, date_to = day_range(params)
    if date_from:
        payments = payments.filter(paid_at__date__gte=date_from)
    if date_to:
        payments = payments.filter(paid_at__date__lte=date_to)
    return payments.order_by("-paid_at", "-pk")


def money(value):
    return f"{value or 0:.2f}"


def journal_summary(payments):
    """Totals of the whole filter (not of one page): per currency, and per payment kind."""
    rows = payments.order_by().values("currency").annotate(
        entries=Count("pk"),
        paid=Sum("amount", filter=Q(is_correction=False)),
        corrected=Sum("amount", filter=Q(is_correction=True)),
        cash=Sum("amount", filter=Q(is_correction=False, payment_type="cash")),
        card=Sum("amount", filter=Q(is_correction=False, payment_type="card")),
        corrections=Count("pk", filter=Q(is_correction=True)),
    )
    found = {row["currency"]: row for row in rows}
    totals = []
    for currency in CURRENCIES:
        row = found.get(currency)
        if not row:
            continue
        totals.append({
            "currency": currency,
            "count": row["entries"],
            "corrections_count": row["corrections"],
            "paid": money(row["paid"]),
            "cash": money(row["cash"]),
            "card": money(row["card"]),
            "corrections": money(row["corrected"]),
            "net": money((row["paid"] or 0) + (row["corrected"] or 0)),
        })
    return {"count": sum(total["count"] for total in totals), "totals": totals}


class DebtPaymentJournalView(SalesAPIView):
    """Nasiya daftari: a page of the shop's debt payments, with totals of the whole filter."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": ("sales.manage_counterparty", "sales.record_debt_payment")}
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[DebtJournalQuerySerializer], responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        DebtJournalQuerySerializer(data=request.query_params).is_valid(raise_exception=True)
        payments = filtered_debt_payments(self.tenant, request.query_params)
        paginator = StandardResultsSetPagination()
        rows = paginator.paginate_queryset(payments, request)
        response = paginator.get_paginated_response(DebtJournalRowSerializer(rows, many=True).data)
        response.data["summary"] = journal_summary(payments)
        return response


class DebtPaymentJournalExportView(SalesAPIView):
    """Nasiya daftari Excelda: the journal's filters, names instead of ids, totals per currency."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "sales.manage_counterparty"
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[DebtJournalQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        DebtJournalQuerySerializer(data=request.query_params).is_valid(raise_exception=True)
        params = request.query_params
        payments = filtered_debt_payments(self.tenant, params)
        if payments.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")
        by_kind = (
            payments.order_by().values("currency", "is_correction", "payment_type").annotate(total=Sum("amount"))
            .order_by("currency", "is_correction", "payment_type")
        )

        def row(payment):
            branch = payment.branch or payment.tenant
            return [
                payment.paid_at,
                payment.counterparty.name,
                payment.counterparty.phone_number or "",
                "Tuzatish" if payment.is_correction else "To‘lov",
                PAYMENT_KINDS.get(payment.payment_type, payment.payment_type),
                payment.amount,
                payment.currency,
                payment.exchange_rate,
                payment.converted_amount_uzs,
                branch.name if branch else "",
                person_name(payment.recorded_by),
                payment.note or "",
            ]

        def kind_label(line):
            entry = "Tuzatish" if line["is_correction"] else "To‘lov"
            return f"{entry} · {PAYMENT_KINDS.get(line['payment_type'], line['payment_type'])} · {line['currency']}"

        # The shared filter text names sale payment kinds; a debt payment has its own three.
        details = [
            (label, PAYMENT_KINDS[params["payment_type"]] if label == "To‘lov turi" else value)
            for label, value in export_details(request, self.tenant)
        ]
        if params.get("kind") in ENTRY_KINDS:
            details.append(("Yozuvlar", ENTRY_KINDS[params["kind"]]))
        return excel_response(
            ["Vaqt (Toshkent)", "Mijoz / hamkor", "Telefon", "Yozuv", "To‘lov turi", "Summa", "Valyuta", "Kurs",
             "So‘m qarziga o‘tdi", "Qabul qilgan do‘kon", "Qabul qildi", "Izoh"],
            (row(payment) for payment in payments.iterator(chunk_size=2000)),
            "ilbi-qarz-tolovlari.xlsx",
            "Qarz to‘lovlari",
            formats={"Telefon": "@", "Summa": MONEY_FORMAT, "Kurs": MONEY_FORMAT, "So‘m qarziga o‘tdi": MONEY_FORMAT},
            widths={"Vaqt (Toshkent)": 20, "Mijoz / hamkor": 32, "Telefon": 18, "Yozuv": 12, "To‘lov turi": 16,
                    "So‘m qarziga o‘tdi": 18, "Qabul qilgan do‘kon": 24, "Qabul qildi": 22, "Izoh": 40},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Nasiya daftari: qarz to‘lovlari",
                "scope": "Joriy filtrlarga mos barcha to‘lov va tuzatishlar",
                "details": details,
                "groups": [{"title": "Summa · valyutalar bo‘yicha", "key": 6, "columns": {5: "Summa"}}],
                "footer": [0],
                "sections": [{
                    "title": "Yozuv va to‘lov turlari bo‘yicha",
                    "value_header": "Summa",
                    "lines": [(kind_label(line), line["total"]) for line in by_kind],
                }],
                "notes": [
                    ("Summa", "Musbat — mijoz qarzini kamaytirgan to‘lov; manfiy — mijozga qaytarilgan haq yoki "
                              "qarzni oshirgan tuzatish. Jami — sof summa."),
                    ("Yozuv", "“To‘lov” — kassada qabul qilingan pul; “Tuzatish” — do‘kon egasi kiritgan hisob "
                              "tuzatishi yoki mijoz haqqini qaytarish."),
                    ("Kurs, So‘m qarziga o‘tdi", "Dollar to‘lovi dollar qarzidan oshsa, ortgani shu kurs bo‘yicha "
                                                 "so‘mga aylantirilib, so‘m qarzidan ayiriladi."),
                    ("Qabul qilgan do‘kon", "To‘lov qaysi do‘kon kassasida qabul qilingan."),
                    ("Vaqt", "To‘lov yozilgan vaqt (Toshkent vaqti); sana filtri shu kun bo‘yicha."),
                ],
            },
        )
