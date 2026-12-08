"""Period report (the monthly report): JSON for the screen and a workbook of several sheets.

Same permissions and period rules as the day-by-day report (it contains that report), and the
same live-only forwarding on the desktop (``LIVE_ONLY_PREFIXES``).
"""

from datetime import date
from decimal import Decimal

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.response import Response

from api.v1.analytics.views.daily_summary_views import PARAMETERS, DailySummaryBaseView, _plain
from apps.accounts.services.deputy_service import acting_name
from apps.analytics.services.daily_summary_service import (
    LABELS,
    MONEY_COLUMNS,
    DailySummaryError,
    excel_rows,
    parse_period,
)
from apps.analytics.services.period_report_service import (
    NOTES,
    TOP_ON_SCREEN,
    PeriodReportService,
    report_file_name,
)
from apps.core.spreadsheets import (
    INTEGER_FORMAT,
    MONEY_FORMAT,
    PERCENT_FORMAT,
    QUANTITY_FORMAT,
    XLSX_MIME,
    heading_lines,
    new_workbook,
    workbook_response,
    write_overview_sheet,
    write_table_sheet,
)


def _json(value):
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {key: _json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json(item) for item in value]
    return value


class PeriodReportBaseView(DailySummaryBaseView):
    def report(self, request):
        start, end = parse_period(request.query_params.get("date_from"), request.query_params.get("date_to"))
        currency = (request.query_params.get("currency") or "UZS").upper()
        return PeriodReportService.build(tenant=self.tenant, start=start, end=end, currency=currency)


class PeriodReportView(PeriodReportBaseView):
    @extend_schema(parameters=PARAMETERS, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        try:
            report = self.report(request)
        except DailySummaryError as exc:
            return Response({"detail": str(exc)}, status=400)
        return Response({
            "currency": report["currency"],
            "date_from": report["date_from"].isoformat(),
            "date_to": report["date_to"].isoformat(),
            "title": report["title"],
            "totals": _plain(report["totals"]),
            "overview": _json(report["overview"]),
            "products": _json(report["products"][:TOP_ON_SCREEN]),
            "products_count": len(report["products"]),
            "categories": _json(report["categories"]),
            "sellers": _json(report["sellers"]),
            "payments": _json(report["payments"]),
            "expense_kinds": _json(report["expense_kinds"]),
            "notes": [{"label": label, "text": text} for label, text in NOTES],
        })


class PeriodReportExportView(PeriodReportBaseView):
    @extend_schema(parameters=PARAMETERS, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        try:
            report = self.report(request)
        except DailySummaryError as exc:
            return Response({"detail": str(exc)}, status=400)
        start, end, currency = report["date_from"], report["date_to"], report["currency"]
        tenant = self.tenant.name
        period = f"{start:%d.%m.%Y} – {end:%d.%m.%Y}"
        context = [("Davr", period), ("Valyuta", currency)]
        title = f"{report['title']} ({currency})"
        workbook = new_workbook(title, tenant)

        def heading(name):
            return {"tenant": tenant, "heading": f"{name} · {report['title']}", "heading_details": context}

        write_overview_sheet(
            workbook, "Umumiy", heading_lines(title, {"tenant": tenant, "heading": title, "heading_details": context}),
            report["overview"], value_header=currency,
        )

        index = {key: position for position, key in enumerate(LABELS)}
        write_table_sheet(
            workbook, list(LABELS.values()), excel_rows(report["daily"]), "Kunma-kun", heading=True,
            formats={LABELS[key]: MONEY_FORMAT for key in MONEY_COLUMNS} | {LABELS["receipts"]: INTEGER_FORMAT},
            widths={LABELS["date"]: 16},
            report=heading("Kunma-kun") | {
                "groups": [
                    {"title": "Jami", "label": currency, "columns": {index[key]: LABELS[key] for key in MONEY_COLUMNS}},
                    {"title": "Cheklar", "label": currency, "columns": {index["receipts"]: LABELS["receipts"]}, "format": INTEGER_FORMAT},
                ],
                "footer": [0, 1],
            },
        )

        money = {"Savdo", "Chegirma", "Aksiya", "Tannarx", "Yalpi foyda"}
        write_table_sheet(
            workbook,
            ["Mahsulot", "Variant", "Kategoriya", "SKU", "Birlik", "Sotildi", "Savdo", "Chegirma", "Aksiya", "Tannarx",
             "Yalpi foyda", "Marja", "Savdodagi ulushi"],
            (
                [row["product"], row["variant"], row["category"], row["sku"], row["unit"], row["quantity"],
                 row["sales"], row["discount"], row["promotion"], row["cost"], row["profit"], row["margin"], row["share"]]
                for row in report["products"]
            ),
            "Tovarlar", heading=True, widths={"Mahsulot": 34},
            formats={"Sotildi": QUANTITY_FORMAT, "Marja": PERCENT_FORMAT, "Savdodagi ulushi": PERCENT_FORMAT}
            | dict.fromkeys(money, MONEY_FORMAT),
            report=heading("Tovarlar bo‘yicha") | {
                "groups": [{"title": "Jami", "label": currency,
                            "columns": {6: "Savdo", 7: "Chegirma", 8: "Aksiya", 9: "Tannarx", 10: "Yalpi foyda"}}],
                "footer": [0],
            },
        )

        write_table_sheet(
            workbook,
            ["Kategoriya", "Tovar turlari", "Savdo", "Chegirma", "Aksiya", "Tannarx", "Yalpi foyda", "Marja",
             "Savdodagi ulushi"],
            (
                [row["name"], row["products"], row["sales"], row["discount"], row["promotion"], row["cost"], row["profit"],
                 row["margin"], row["share"]]
                for row in report["categories"]
            ),
            "Kategoriyalar", heading=True, widths={"Kategoriya": 30},
            formats={"Tovar turlari": INTEGER_FORMAT, "Marja": PERCENT_FORMAT, "Savdodagi ulushi": PERCENT_FORMAT}
            | dict.fromkeys(money, MONEY_FORMAT),
            report=heading("Kategoriyalar bo‘yicha") | {
                "groups": [{"title": "Jami", "label": currency,
                            "columns": {2: "Savdo", 3: "Chegirma", 4: "Aksiya", 5: "Tannarx", 6: "Yalpi foyda"}}],
                "footer": [0],
            },
        )

        seller_money = [
            "Savdo", "O‘rtacha chek", "Naqd", "Karta", "Nasiya", "Bonus bilan", "Chegirma", "Aksiya",
            "Qaytarildi", "Yalpi foyda",
        ]
        write_table_sheet(
            workbook,
            ["Sotuvchi", "Cheklar", *seller_money, "Savdodagi ulushi"],
            (
                [row["name"], row["receipts"], row["sales"], row["average"], row["cash"], row["card"], row["debt"],
                 row["bonus"], row["discount"], row["promotion"], row["returned"], row["profit"], row["share"]]
                for row in report["sellers"]
            ),
            "Sotuvchilar", heading=True, widths={"Sotuvchi": 28},
            formats={"Cheklar": INTEGER_FORMAT, "Savdodagi ulushi": PERCENT_FORMAT} | dict.fromkeys(seller_money, MONEY_FORMAT),
            report=heading("Sotuvchilar bo‘yicha") | {
                "groups": [
                    {"title": "Jami", "label": currency,
                     "columns": {2: "Savdo", 4: "Naqd", 5: "Karta", 6: "Nasiya", 7: "Bonus bilan", 8: "Chegirma",
                                 9: "Aksiya", 10: "Qaytarildi", 11: "Yalpi foyda"}},
                    {"title": "Cheklar", "label": currency, "columns": {1: "Cheklar"}, "format": INTEGER_FORMAT},
                ],
                "footer": [0, 1],
            },
        )

        write_table_sheet(
            workbook,
            ["Sana", "Turi", "Izoh", "Kiritdi", "Summa"],
            (
                [row.date, row.category, row.note, acting_name(row.recorded_by, row.tenant_id, row.created_at), row.amount]
                for row in report["expenses"].iterator(chunk_size=500)
            ),
            "Xarajatlar", heading=True, widths={"Sana": 14, "Izoh": 44},
            formats={"Summa": MONEY_FORMAT},
            report=heading("Xarajatlar") | {
                "groups": [{"title": "Jami", "label": currency, "columns": {4: "Summa"}}],
                "footer": [0],
            },
        )

        write_table_sheet(
            workbook, ["Ko‘rsatkich", "Qanday hisoblanadi"], NOTES, "Qo‘llanma", heading=True,
            widths={"Ko‘rsatkich": 30, "Qanday hisoblanadi": 100},
            report={"tenant": tenant, "heading": "Qanday hisoblanadi", "heading_details": context},
        )
        return workbook_response(workbook, report_file_name(start, end, currency))
