"""Day-by-day summary report (F-27): JSON for the screen and the same figures as Excel.

It shows cost and profit, so it needs ``catalog.view_cost_price`` on top of the dashboard
permission. It reads the supplier ledger, which lives only on the server, so the desktop
forwards it live (``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``).
"""

from datetime import date
from decimal import Decimal

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response

from api.mixins import OwnerStaffOnlyAPIView
from api.permissions import HasEmployeePermission
from apps.accounts.services.permission_service import PermissionService
from apps.analytics.services.daily_summary_service import (
    LABELS,
    MONEY_COLUMNS,
    NOTES,
    DailySummaryError,
    DailySummaryService,
    excel_rows,
    parse_period,
)
from apps.core.spreadsheets import MONEY_FORMAT, XLSX_MIME, excel_response

COST_PERMISSION = "catalog.view_cost_price"
PARAMETERS = [
    OpenApiParameter("date_from", OpenApiTypes.DATE, description="Default: the 1st of this month."),
    OpenApiParameter("date_to", OpenApiTypes.DATE, description="Default: today. At most 366 days in all."),
    OpenApiParameter("currency", str, enum=["UZS", "USD"], description="Default: UZS."),
]


def _plain(row):
    return {
        key: value.isoformat() if isinstance(value, date) else str(value) if isinstance(value, Decimal) else value
        for key, value in row.items()
    }


class DailySummaryBaseView(OwnerStaffOnlyAPIView):
    required_permission = "analytics.view_dashboard"
    permission_classes = [HasEmployeePermission]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not PermissionService.has_permission(request.user, COST_PERMISSION, tenant=self.tenant, employee=self.employee):
            raise PermissionDenied("Bu hisobotda tannarx va foyda bor: asl narxni ko‘rish ruxsati kerak.")

    def report(self, request):
        start, end = parse_period(request.query_params.get("date_from"), request.query_params.get("date_to"))
        currency = (request.query_params.get("currency") or "UZS").upper()
        return DailySummaryService.build(tenant=self.tenant, start=start, end=end, currency=currency)


class DailySummaryView(DailySummaryBaseView):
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
            "days": [_plain(row) for row in report["days"]],
            "totals": _plain(report["totals"]),
            "columns": [{"key": key, "label": label} for key, label in LABELS.items()],
            "notes": [{"label": label, "text": text} for label, text in NOTES],
        })


class DailySummaryExportView(DailySummaryBaseView):
    @extend_schema(parameters=PARAMETERS, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        try:
            report = self.report(request)
        except DailySummaryError as exc:
            return Response({"detail": str(exc)}, status=400)
        headers = list(LABELS.values())
        index = {key: position for position, key in enumerate(LABELS)}
        start, end, currency = report["date_from"], report["date_to"], report["currency"]
        return excel_response(
            headers,
            excel_rows(report),
            f"ilbi-kunlik-hisobot-{start.isoformat()}-{end.isoformat()}-{currency}.xlsx",
            "Kunma-kun hisobot",
            formats={LABELS[key]: MONEY_FORMAT for key in MONEY_COLUMNS} | {LABELS["receipts"]: "#,##0"},
            widths={LABELS["date"]: 16},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": f"Kunma-kun umumiy hisobot ({currency})",
                "scope": "Davrdagi har bir kun, bitta valyutada",
                "details": [
                    ("Davr", f"{start:%d.%m.%Y} – {end:%d.%m.%Y}"),
                    ("Valyuta", currency),
                ],
                "groups": [
                    {"title": "Davr bo‘yicha jami", "label": currency, "columns": {index[key]: LABELS[key] for key in MONEY_COLUMNS}},
                    {"title": "Cheklar soni", "label": "Jami", "columns": {index["receipts"]: LABELS["receipts"]}, "format": "#,##0"},
                ],
                "footer": [0, 1],
                "notes": NOTES,
            },
        )
