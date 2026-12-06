"""Excel files of the cash desk lists: expenses, extra income and Z-reports (owner only).

Each file follows its list's filters (search and the date_from–date_to days of the entries), so the
file holds what the page shows, with names instead of ids and totals per currency.
"""

from django.db.models import Sum
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from api.permissions import HasEmployeePermission, IsOwner
from api.v1.cashbox.views.cashbox_views import _BaseCashboxAPIView, filter_cashbox_rows
from api.v1.exports import export_details
from apps.cashbox.models import CashExpense, CashIncome, DailyCashReport
from apps.cashbox.services.cashbox_service import CashboxService
from apps.core.spreadsheets import MAX_EXPORT_ROWS, MONEY_FORMAT, XLSX_MIME, excel_response

TOO_MANY = "Eksport 20 000 qatordan oshdi. Sana yoki qidiruvni toraytiring."
CURRENCIES = ("UZS", "USD")


class CashboxExportQuerySerializer(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True)
    date_from = serializers.DateField(required=False, help_text="First day (YYYY-MM-DD) of the entries.")
    date_to = serializers.DateField(required=False, help_text="Last day (YYYY-MM-DD) of the entries.")

    def validate(self, attrs):
        if attrs.get("date_from") and attrs.get("date_to") and attrs["date_from"] > attrs["date_to"]:
            raise ValidationError({"date_to": "Tugash sanasi boshlanish sanasidan oldin bo‘lmasin."})
        return attrs


def person(user):
    """A staff member as the page names them: full name, else login, else phone."""
    return " ".join(part for part in (user.first_name, user.last_name) if part).strip() or user.username or user.phone_number


def shift_label(entry):
    if entry.shift_report_id:
        return f"Z-#{entry.shift_report_id}"
    return "Ochiq smena" if entry.shift_id else "—"


class _CashboxExportView(_BaseCashboxAPIView):
    permission_classes = [IsOwner, HasEmployeePermission]
    http_method_names = ["get", "head", "options"]

    def checked(self, request):
        query = CashboxExportQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)


class _CashEntryExportView(_CashboxExportView):
    model = None
    kind_field = ""
    kind_header = ""
    kind_plural = ""
    title = ""
    heading = ""
    filename = ""
    recorded_header = ""
    notes = ()

    @extend_schema(parameters=[CashboxExportQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        self.checked(request)
        entries = filter_cashbox_rows(
            self.model.objects.filter(tenant=self.tenant).select_related("recorded_by"), request, self.kind_field,
        ).order_by("-date", "-pk")
        if entries.count() > MAX_EXPORT_ROWS:
            raise ValidationError(TOO_MANY)
        kinds = (
            entries.order_by().values(self.kind_field, "currency").annotate(total=Sum("amount"))
            .order_by("currency", "-total", self.kind_field)
        )

        def row(entry):
            return [
                entry.date,
                getattr(entry, self.kind_field),
                entry.amount,
                entry.currency,
                entry.note or "",
                person(entry.recorded_by),
                shift_label(entry),
                entry.created_at,
            ]

        return excel_response(
            ["Sana", self.kind_header, "Summa", "Valyuta", "Izoh", self.recorded_header, "Z-hisobot",
             "Kiritilgan vaqt"],
            (row(entry) for entry in entries.iterator(chunk_size=2000)),
            self.filename,
            self.title,
            formats={"Summa": MONEY_FORMAT},
            widths={"Sana": 14, self.kind_header: 28, "Izoh": 40, self.recorded_header: 24, "Z-hisobot": 16,
                    "Kiritilgan vaqt": 20},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": self.heading,
                "scope": "Joriy filtrlarga mos barcha yozuvlar",
                "details": export_details(request, self.tenant),
                "groups": [{"title": "Summa · valyutalar bo‘yicha", "key": 3, "columns": {2: "Summa"}}],
                "footer": [0],
                "sections": [{
                    "title": f"{self.kind_plural} bo‘yicha",
                    "lines": [(f"{line[self.kind_field]} · {line['currency']}", line["total"]) for line in kinds],
                }],
                "notes": list(self.notes),
            },
        )


class CashExpenseExportView(_CashEntryExportView):
    """Kassa chiqimlari (xarajatlar) Excelda: ro‘yxat filtrlari bo‘yicha."""

    model = CashExpense
    kind_field = "category"
    kind_header = "Toifa"
    kind_plural = "Toifalar"
    title = "Kassa chiqimlari"
    heading = "Kassa chiqimlari (xarajatlar)"
    filename = "ilbi-kassa-chiqimlari.xlsx"
    recorded_header = "Kiritgan xodim"
    notes = (
        ("Sana", "Chiqim yozilgan kun; sana filtri shu kun bo‘yicha."),
        ("Toifa", "Xodim tanlagan yoki yozgan xarajat turi."),
        ("Summa", "Kassadan chiqqan pul; jami har valyuta bo‘yicha alohida."),
        ("Z-hisobot", "Chiqim qaysi smena yopilishida hisobga olingan. «Ochiq smena» — smena hali yopilmagan."),
        ("Kiritilgan vaqt", "Chiqim tizimga yozilgan vaqt (Toshkent vaqti)."),
    )


class CashIncomeExportView(_CashEntryExportView):
    """Kassaga qo‘shimcha kirimlar Excelda: ro‘yxat filtrlari bo‘yicha."""

    model = CashIncome
    kind_field = "source"
    kind_header = "Manba"
    kind_plural = "Manbalar"
    title = "Kassa kirimlari"
    heading = "Kassaga qo‘shimcha kirimlar"
    filename = "ilbi-kassa-kirimlari.xlsx"
    recorded_header = "Qabul qilgan xodim"
    notes = (
        ("Sana", "Kirim yozilgan kun; sana filtri shu kun bo‘yicha."),
        ("Manba", "Pul qayerdan kelgani (savdodan tashqari kirim)."),
        ("Summa", "Kassaga kirgan pul; jami har valyuta bo‘yicha alohida."),
        ("Z-hisobot", "Kirim qaysi smena yopilishida hisobga olingan. «Ochiq smena» — smena hali yopilmagan."),
        ("Kiritilgan vaqt", "Kirim tizimga yozilgan vaqt (Toshkent vaqti)."),
    )


# Money columns of a Z-report row, as (header, field without its _uzs/_usd suffix, summed in the totals).
Z_MONEY = (
    ("Boshlang‘ich naqd", "opening_cash", False),
    ("Naqd savdo", "total_sale_cash", True),
    ("Qarzdan naqd", "collected_debt_cash", True),
    ("Qo‘shimcha kirim", "total_extra_income", True),
    ("Chiqim", "total_expenses", True),
    ("Naqd qaytarildi", "refund_cash", True),
    ("Kutilgan naqd", "expected_cash", False),
    ("Sanalgan naqd", "actual_cash", False),
    ("Tafovut", "discrepancy", True),
    ("Karta savdo", "total_sale_card", True),
    ("Nasiya savdo", "total_sale_debt", True),
    ("Karta qaytarildi", "refund_card", True),
    ("Bekor qilingan nasiya", "voided_debt", True),
    ("Chegirma", "discount", True),
)
Z_HEADERS = [
    "Z-hisobot", "Sana", "Yopgan xodim", "Valyuta", *(header for header, _, _ in Z_MONEY),
    "Tafovut holati", "Tafovut sababi", "Izoh", "Smena ochilgan", "Smena yopilgan",
]


def discrepancy_state(value):
    return "Aniq" if not value else "Kamomad" if value < 0 else "Ortiqcha"


class DailyCashReportExportView(_CashboxExportView):
    """Z-hisobotlar (yopilgan smenalar) Excelda: ro‘yxat filtrlari bo‘yicha."""

    @extend_schema(parameters=[CashboxExportQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        self.checked(request)
        reports = CashboxService.with_discount_totals(CashboxService.with_void_totals(
            DailyCashReport.objects.filter(tenant=self.tenant).select_related("closed_by", "shift"),
        )).order_by("-closed_at", "-pk")
        reports = filter_cashbox_rows(reports, request, "staff_notes")
        count = reports.count()
        if count > MAX_EXPORT_ROWS // 2:  # A shift with dollars gives two rows.
            raise ValidationError(TOO_MANY)

        def rows():
            for report in reports.iterator(chunk_size=500):
                for currency in CURRENCIES:
                    money = [getattr(report, f"{field}_{currency.lower()}") for _, field, _ in Z_MONEY]
                    if currency != "UZS" and not any(money):
                        continue
                    discrepancy = getattr(report, f"discrepancy_{currency.lower()}")
                    yield [
                        f"Z-#{report.pk}",
                        report.date,
                        person(report.closed_by),
                        currency,
                        *money,
                        discrepancy_state(discrepancy),
                        report.discrepancy_reason if discrepancy else "",
                        report.staff_notes,
                        report.shift.opened_at if report.shift_id else None,
                        report.closed_at,
                    ]

        summed = {
            Z_HEADERS.index(header): header for header, _, in_totals in Z_MONEY if in_totals
        }
        details = export_details(request, self.tenant)
        return excel_response(
            Z_HEADERS,
            rows(),
            "ilbi-z-hisobotlar.xlsx",
            "Z-hisobotlar",
            formats=dict.fromkeys((header for header, _, _ in Z_MONEY), MONEY_FORMAT),
            widths={
                "Z-hisobot": 14, "Sana": 14, "Yopgan xodim": 24, "Valyuta": 11, "Tafovut holati": 14,
                "Tafovut sababi": 36, "Izoh": 36, "Smena ochilgan": 20, "Smena yopilgan": 20,
                **dict.fromkeys((header for header, _, _ in Z_MONEY), 17),
            },
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Kassa Z-hisobotlari (yopilgan smenalar)",
                "scope": "Joriy filtrlarga mos barcha Z-hisobotlar",
                "heading_details": details,
                "details": [*details, ("Z-hisobotlar soni", count)],
                "groups": [{"title": "Smenalar · valyutalar bo‘yicha", "key": 3, "columns": summed}],
                "footer": [0],
                "notes": [
                    ("Qator", "Har Z-hisobot uchun so‘mda bitta qator; dollar harakati bo‘lgan smenada dollar qatori ham bor."),
                    ("Sana", "Smena yopilgan kun; sana filtri shu kun bo‘yicha."),
                    ("Kutilgan naqd", "Boshlang‘ich naqd + naqd savdo + qarzdan naqd + qo‘shimcha kirim − chiqim − naqd qaytarildi."),
                    ("Tafovut", "Sanalgan naqd − kutilgan naqd: manfiy bo‘lsa kamomad, musbat bo‘lsa ortiqcha."),
                    ("Karta va nasiya", "Kassadagi naqdga kirmaydi: savdo hajmini ko‘rsatadi."),
                    ("Karta qaytarildi", "Smenada kartaga qaytarilgan pul; bekor qilingan nasiya — bekor qilingan nasiya savdolari."),
                    ("Chegirma", "Smena savdolaridan ayrilgan chegirma."),
                    ("Smena ochilgan, yopilgan", "Toshkent vaqti bo‘yicha."),
                    ("Jami", "Boshlang‘ich, kutilgan va sanalgan naqd qo‘shilmaydi: ular har smenaning o‘z qoldig‘i."),
                ],
            },
        )
