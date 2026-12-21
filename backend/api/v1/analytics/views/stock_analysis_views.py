"""Warehouse analysis: reorder, stock on a date, ABC, out-of-stock days, frozen
money and unsold goods, as JSON for the screen and as Excel.

They need ``inventory.view_stock``. Money (prices, cost, revenue, profit, values) is shown only
with ``catalog.view_cost_price``, and supplier names only with ``inventory.view_supplier``; the
server leaves those fields out otherwise. Stock norms live on the server only, so the desktop
forwards these routes live (``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``).
"""

from datetime import date, timedelta
from decimal import Decimal

from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.response import Response

from api.mixins import OwnerStaffOnlyAPIView
from api.permissions import HasEmployeePermission
from api.query_params import positive_id
from apps.accounts.services.permission_service import PermissionService
from apps.analytics.services.stock_analysis_service import (
    ABC_WINDOW_DAYS,
    MAX_OOS_DAYS,
    MAX_PERIOD_DAYS,
    NO_SUPPLIER,
    UNSOLD_CHOICES,
    StockAnalysisError,
    StockAnalysisService,
    parse_day,
)
from apps.core.spreadsheets import (
    INTEGER_FORMAT,
    MAX_EXCEL_DATA_ROWS,
    MONEY_FORMAT,
    PERCENT_FORMAT,
    QUANTITY_FORMAT,
    XLSX_MIME,
    excel_response,
)

COST_PERMISSION = "catalog.view_cost_price"
SUPPLIER_PERMISSION = "inventory.view_supplier"
ROWS_ON_SCREEN = 1000
TRUE = {"1", "true", "yes", "ha"}
STATE_LABELS = {"out": "Tugagan", "urgent": "Shoshilinch", "order": "Buyurtma kerak", "enough": "Yetarli"}
STABILITY_LABELS = {"X": "Barqaror", "Y": "O‘zgaruvchan", "Z": "Beqaror", "new": "Yangi tovar"}
BASIS_LABELS = {"period": "Davrdagi sotuv", "before": "Oldingi 90 kun"}

COMMON = [
    OpenApiParameter("currency", str, enum=["UZS", "USD"], description="Default: UZS. Products of this currency."),
    OpenApiParameter("category", int, description="A category with its subcategories."),
    OpenApiParameter("search", str, description="Name, SKU, code or barcode."),
]
PERIOD = [
    OpenApiParameter("date_from", OpenApiTypes.DATE),
    OpenApiParameter("date_to", OpenApiTypes.DATE, description="Default: today."),
]

# Fields left out without the money permission, by part of the answer.
MONEY_FIELDS = {
    "reorder": {
        "rows": {"unit_cost", "order_sum", "daily_profit"},
        "groups": {"order_sum", "unpriced"},
        "totals": {"order_sum", "unpriced"},
    },
    "balance": {
        "rows": {"unit_cost", "opening_value", "closing_value", "sale_value"},
        "totals": {"opening_value", "closing_value", "sale_value", "unpriced"},
    },
    "abc": {
        "rows": {"revenue", "profit", "class_revenue", "class_profit", "share_revenue", "share_profit"},
        "windows_in_rows": {"revenue", "profit"},
        "summary": {"revenue", "profit"},
        "totals": {"revenue", "profit"},
    },
    "oos": {
        "rows": {"price", "unit_profit", "lost_revenue", "lost_profit"},
        "totals": {"lost_revenue", "lost_profit"},
    },
    "frozen": {
        "rows": {"unit_cost", "value", "frozen"},
        "totals": {"stock_value", "frozen", "share", "unpriced"},
    },
    "unsold": {
        "rows": {"unit_cost", "value"},
        "totals": {"value", "unpriced"},
    },
}

NOTES = {
    "reorder": [
        ("Kunlik o‘rtacha sotuv", "Oxirgi N kunda (sozlamada) sotilgan miqdor ÷ tovar omborda bo‘lgan kunlar. Tovar butunlay tugagan kunlar hisobga olinmaydi, shuning uchun tugab qolish o‘rtachani pasaytirmaydi."),
        ("Norma (kerakli qoldiq)", "Kunlik o‘rtacha × (yetkazib berish kunlari + buyurtma yetadigan kunlar). Tovarga minimal qoldiq qo‘yilgan bo‘lsa, norma undan kam bo‘lmaydi."),
        ("Buyurtma", "Norma − hozirgi qoldiq, yuqoriga yaxlitlangan (“dona” tovar butun son)."),
        ("Necha kunga yetadi", "Hozirgi qoldiq ÷ kunlik o‘rtacha. Yetkazib berish kunlaridan kam bo‘lsa — shoshilinch."),
        ("Kunlik foyda", "Kunlik o‘rtacha × bitta tovardan o‘rtacha yalpi foyda (shu kunlardagi savdodan)."),
        ("Buyurtma summasi", "Buyurtma × oxirgi kirim narxi. Kirim narxi bo‘lmagan tovar summasiz."),
        ("Ta’minotchi", "Tovarni oxirgi olib kelgan ta’minotchi (partiya yoki kirim bo‘yicha)."),
    ],
    "balance": [
        ("Davr boshida", "Boshlanish sanasidan oldingi kun oxiridagi qoldiq."),
        ("Davr oxirida", "Tugash sanasi oxiridagi qoldiq. Bugungi qoldiqdan keyingi harakatlar ayirib hisoblanadi."),
        ("Sotildi", "Sotuvlar, bekor qilingan (omborga qaytgan) sotuvlar ayirilgan."),
        ("Tuzatish", "Qo‘lda tuzatish va inventarizatsiya farqlari (+ ortiqcha, − kamomad)."),
        ("Do‘konlararo", "Boshqa do‘konga jo‘natilgan (−) va qabul qilingan (+) tovarlar."),
        ("Tannarxda", "Qoldiq × shu sanagacha oxirgi kirim narxi (bo‘lmasa hozirgi oxirgi tannarx)."),
        ("Sotuv narxida", "Davr oxiridagi qoldiq × bugungi tavsiya etilgan narx."),
    ],
    "abc": [
        ("Oraliqlar", "Tahlil sanasigacha uchta 30 kunlik oraliq: 61–90, 31–60 va oxirgi 30 kun."),
        ("A, B, C", "Tovarlar ulushi bo‘yicha saralanadi: jami 80% gacha bo‘lganlari A, 95% gacha B, qolgani C. Zarar keltirgan tovar foyda bo‘yicha C."),
        ("Barqarorlik", "Uch oraliqdagi sotuv soni qanchalik teng: o‘zgarish 25% gacha — barqaror, 50% gacha — o‘zgaruvchan, undan ko‘p — beqaror. Omborga kelganiga 60 kun to‘lmagan tovar — yangi."),
        ("Necha kunga yetadi", "Hozirgi qoldiq ÷ oxirgi 30 kunlik kunlik sotuv."),
    ],
    "oos": [
        ("Tugagan kun", "Kun boshida ham, oxirida ham qoldiq bo‘lmagan va kun ichida harakat bo‘lmagan kun. Tovar omborga birinchi marta kelgunicha bo‘lgan kunlar sanalmaydi."),
        ("Kunlik o‘rtacha", "Davrda sotilgan ÷ tovar bo‘lgan kunlar. Butun davr tugagan bo‘lsa, undan oldingi 90 kun bo‘yicha."),
        ("Yo‘qotilgan miqdor", "Kunlik o‘rtacha × tugagan kunlar."),
        ("Yo‘qotilgan savdo va foyda", "Yo‘qotilgan miqdor × o‘rtacha sotuv narxi va bitta tovardan o‘rtacha foyda."),
    ],
    "frozen": [
        ("Norma", "Buyurtma tavsiyasidagi kabi: kunlik o‘rtacha × (yetkazib berish + buyurtma yetadigan kunlar), minimal qoldiqdan kam emas."),
        ("Ortiqcha", "Qoldiq − norma. Umuman sotilmayotgan tovarning butun qoldig‘i (minimaldan ortig‘i) ortiqcha."),
        ("Muzlagan mablag‘", "Ortiqcha × bitta tovar tannarxi (qolgan partiyalar o‘rtachasi, bo‘lmasa oxirgi kirim narxi)."),
        ("Ortiqcha ulushi", "Ortiqcha ÷ tovar qoldig‘i: qoldiqning qancha qismi normadan ortiq."),
        ("Ombordagi ulush", "Jami muzlagan mablag‘ ÷ butun ombor qoldig‘i tannarxi."),
    ],
    "unsold": [
        ("Sotilmagan kunlar", "Oxirgi sotuvdan beri; hech sotilmagan bo‘lsa, oxirgi kirimdan beri."),
        ("Oxirgi kirim", "Oxirgi kirim sanasi va miqdori."),
        ("Oxirgi inventarizatsiya", "Tovar sanalgan oxirgi yakunlangan inventarizatsiya sanasi."),
        ("Qiymati", "Qoldiq × bitta tovar tannarxi (qolgan partiyalar o‘rtachasi, bo‘lmasa oxirgi kirim narxi)."),
    ],
}


# Without the money permission an order by a money figure would still tell it, so these reports
# are ordered by quantities instead (the screen and the Excel file alike).
QUANTITY_ORDER = {
    "abc": lambda row: (-row["quantity"], row["name"].lower()),
    "oos": lambda row: (-row["lost_quantity"], -row["out_days"], row["name"].lower()),
    "frozen": lambda row: (row["excess_days"] is not None, -(row["excess_days"] or 0), -row["excess"], row["name"].lower()),
    "unsold": lambda row: (not row["never_sold"], -(row["days_without_sale"] or 0), row["name"].lower()),
}


def plain(value):
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return {key: plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(item) for item in value]
    return value


def strip(report, kind, *, money, suppliers):
    """Leave out what the person may not see."""
    hidden = MONEY_FIELDS[kind]
    if not money:
        for part in ("rows", "groups"):
            for row in report.get(part, []):
                for key in hidden.get(part, ()):
                    row.pop(key, None)
        for row in report.get("rows", []):
            for window in row.get("windows", []):
                for key in hidden.get("windows_in_rows", ()):
                    window.pop(key, None)
        for key in hidden.get("summary", ()):
            report.get("summary", {}).pop(key, None)
        for key in hidden.get("totals", ()):
            report["totals"].pop(key, None)
    if not suppliers:
        for row in report.get("rows", []):
            row.pop("supplier", None)
        if "groups" in report:
            report["groups"] = []
    return report


class StockAnalysisBaseView(OwnerStaffOnlyAPIView):
    kind = ""
    required_permission = "inventory.view_stock"
    permission_classes = [HasEmployeePermission]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        self.money = PermissionService.has_permission(request.user, COST_PERMISSION, tenant=self.tenant, employee=self.employee)
        self.suppliers = PermissionService.has_permission(
            request.user, SUPPLIER_PERMISSION, tenant=self.tenant, employee=self.employee
        )

    def filters(self, request):
        params = request.query_params
        return {
            "currency": (params.get("currency") or "UZS").upper(),
            "category": positive_id(params.get("category"), "category"),
            "search": (params.get("search") or "").strip()[:100],
        }

    def build(self, request):
        raise NotImplementedError

    def report(self, request):
        report = strip(self.build(request), self.kind, money=self.money, suppliers=self.suppliers)
        order = QUANTITY_ORDER.get(self.kind)
        if order and not self.money:
            report["rows"].sort(key=order)
        return report

    def answer(self, request):
        try:
            report = self.report(request)
        except StockAnalysisError as exc:
            return None, Response({"detail": str(exc)}, status=400)
        return report, None


class StockAnalysisView(StockAnalysisBaseView):
    def get(self, request):
        report, error = self.answer(request)
        if error:
            return error
        rows = report.pop("rows")
        body = plain(report)
        body["rows"] = plain(rows[:ROWS_ON_SCREEN])
        body["rows_total"] = len(rows)
        body["money"] = self.money
        body["suppliers"] = self.suppliers
        body["notes"] = [{"label": label, "text": text} for label, text in NOTES[self.kind]]
        return Response(body)


class StockAnalysisExportView(StockAnalysisBaseView):
    title = ""
    file_name = ""

    def columns(self, report):
        """``(header, key or getter, number format, needs money)`` of each column."""
        raise NotImplementedError

    def details(self, report):
        return []

    def get(self, request):
        report, error = self.answer(request)
        if error:
            return error
        if len(report["rows"]) > MAX_EXCEL_DATA_ROWS:
            return Response({"detail": "Excel varag‘iga sig‘maydi: filtrlarni toraytiring."}, status=400)
        columns = [column for column in self.columns(report) if self.money or not column[3]]
        if not self.suppliers:
            columns = [column for column in columns if column[0] != "Ta’minotchi"]
        headers = [column[0] for column in columns]
        formats = {column[0]: column[2] for column in columns if column[2]}

        def value(row, getter):
            return getter(row) if callable(getter) else row.get(getter)

        rows = ([value(row, column[1]) for column in columns] for row in report["rows"])
        currency = report["currency"]
        details = [("Valyuta", currency), *self.details(report)]
        groups = self.groups(headers)
        stamp = timezone.localdate().isoformat()
        return excel_response(
            headers, rows, self.file_name.format(currency=currency, date=stamp), self.title,
            formats=formats, widths={"Tovar": 36, "Ta’minotchi": 24},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": f"{self.title} ({currency})",
                "scope": "Tanlangan filtrlar bo‘yicha barcha tovarlar",
                "details": details,
                "groups": groups,
                "footer": list(range(len(groups))),
                "notes": NOTES[self.kind] + ([] if self.money else [("Pul ustunlari", "Asl narxni ko‘rish ruxsati bo‘lmagani uchun narx va summalar kiritilmadi.")]),
            },
        )

    def groups(self, headers):
        money = {index: header for index, header in enumerate(headers) if header in self.money_totals}
        return [{"title": "Jami", "label": "Jami", "columns": money}] if money else []

    money_totals = ()


def _yes(value):
    return str(value or "").lower() in TRUE


def _period(request, *, default_days, max_days):
    params = request.query_params
    today = timezone.localdate()
    end = parse_day(params["date_to"], "Tugash sanasi") if params.get("date_to") else today
    start = parse_day(params["date_from"], "Boshlanish sanasi") if params.get("date_from") else end - timedelta(days=default_days - 1)
    if start > end:
        raise StockAnalysisError("Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.")
    if (end - start).days + 1 > max_days:
        raise StockAnalysisError(f"Oraliq ko‘pi bilan {max_days} kun bo‘lishi mumkin.")
    return start, end


def _day(value):
    return value.strftime("%d.%m.%Y") if value else None


# ---------------------------------------------------------------- reorder


class ReorderMixin:
    kind = "reorder"

    def build(self, request):
        params = request.query_params
        self.supplier_filter = (params.get("supplier") or "").strip()[:400] if self.suppliers else ""
        self.show_all = _yes(params.get("all"))
        return StockAnalysisService.reorder(
            self.tenant, **self.filters(request), supplier=self.supplier_filter or None, show_all=self.show_all,
        )


class ReorderView(ReorderMixin, StockAnalysisView):
    @extend_schema(
        parameters=[*COMMON, OpenApiParameter("supplier", str, description="A supplier's name; '-' for none."),
                    OpenApiParameter("all", bool, description="Also products that need no order.")],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        return super().get(request)


class ReorderExportView(ReorderMixin, StockAnalysisExportView):
    title = "Buyurtma tavsiyasi"
    file_name = "ilbi-buyurtma-tavsiyasi-{date}-{currency}.xlsx"
    money_totals = ("Buyurtma summasi",)

    @extend_schema(parameters=[*COMMON, OpenApiParameter("supplier", str), OpenApiParameter("all", bool)], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        return [
            ("Ta’minotchi", lambda row: row.get("supplier") or NO_SUPPLIER, None, False),
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Shtrix-kod", "barcode", None, False),
            ("Birlik", "unit", None, False),
            ("Qoldiq", "stock", QUANTITY_FORMAT, False),
            ("Kunlik o‘rtacha", "average", QUANTITY_FORMAT, False),
            ("Necha kunga yetadi", "days_left", "0.0", False),
            ("Yetkazib berish, kun", "lead_days", INTEGER_FORMAT, False),
            ("Minimal qoldiq", "min_quantity", QUANTITY_FORMAT, False),
            ("Norma", "norm", QUANTITY_FORMAT, False),
            ("Buyurtma", "order", QUANTITY_FORMAT, False),
            ("Holat", lambda row: STATE_LABELS[row["state"]], None, False),
            ("Kunlik foyda", "daily_profit", MONEY_FORMAT, True),
            ("Oxirgi kirim narxi", "unit_cost", MONEY_FORMAT, True),
            ("Buyurtma summasi", "order_sum", MONEY_FORMAT, True),
        ]

    def details(self, report):
        rule = report["rule"]
        chosen = self.supplier_filter
        return [
            *([("Ta’minotchi", NO_SUPPLIER if chosen == "-" else chosen)] if chosen else []),
            ("Ro‘yxat", "Barcha sotilayotgan tovarlar" if self.show_all else "Faqat buyurtma kerak bo‘lgan tovarlar"),
            ("O‘rtacha sotuv", f"{_day(date.fromisoformat(rule['history_from']))} – {_day(date.fromisoformat(rule['history_to']))} ({rule['history_days']} kun)"),
            ("Yetkazib berish (umumiy)", f"{rule['lead_days']} kun"),
            ("Buyurtma yetadigan kunlar", f"{rule['cover_days']} kun"),
        ]


# ---------------------------------------------------------------- stock on a date


class BalanceMixin:
    kind = "balance"

    def build(self, request):
        start, end = _period(request, default_days=1, max_days=MAX_PERIOD_DAYS)
        return StockAnalysisService.balance(
            self.tenant, start=start, end=end, **self.filters(request), show_zero=_yes(request.query_params.get("zero")),
        )


class BalanceView(BalanceMixin, StockAnalysisView):
    @extend_schema(
        parameters=[*COMMON, *PERIOD, OpenApiParameter("zero", bool, description="Also products with no stock and no movement.")],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        return super().get(request)


class BalanceExportView(BalanceMixin, StockAnalysisExportView):
    title = "Qoldiq va harakat"
    file_name = "ilbi-qoldiq-va-harakat-{date}-{currency}.xlsx"
    money_totals = ("Boshida, tannarxda", "Oxirida, tannarxda", "Oxirida, sotuv narxida")

    @extend_schema(parameters=[*COMMON, *PERIOD, OpenApiParameter("zero", bool)], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        return [
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Birlik", "unit", None, False),
            ("Davr boshida", "opening", QUANTITY_FORMAT, False),
            ("Kirim", "intake", QUANTITY_FORMAT, False),
            ("Mijoz qaytardi", "customer_returns", QUANTITY_FORMAT, False),
            ("Sotildi", "sold", QUANTITY_FORMAT, False),
            ("Ta’minotchiga qaytarildi", "supplier_returns", QUANTITY_FORMAT, False),
            ("Hisobdan chiqarildi", "write_offs", QUANTITY_FORMAT, False),
            ("Tuzatish", "adjustments", QUANTITY_FORMAT, False),
            ("Do‘konlararo", "transfers", QUANTITY_FORMAT, False),
            ("To‘plam", "bundles", QUANTITY_FORMAT, False),
            ("Davr oxirida", "closing", QUANTITY_FORMAT, False),
            ("Asl narx", "unit_cost", MONEY_FORMAT, True),
            ("Boshida, tannarxda", "opening_value", MONEY_FORMAT, True),
            ("Oxirida, tannarxda", "closing_value", MONEY_FORMAT, True),
            ("Oxirida, sotuv narxida", "sale_value", MONEY_FORMAT, True),
        ]

    def details(self, report):
        start, end = report["date_from"], report["date_to"]
        period = _day(end) if start == end else f"{_day(start)} – {_day(end)}"
        return [("Sana" if start == end else "Davr", period)]


# ---------------------------------------------------------------- ABC


class AbcMixin:
    kind = "abc"

    def build(self, request):
        params = request.query_params
        end = parse_day(params["date_to"], "Tahlil sanasi") if params.get("date_to") else None
        return StockAnalysisService.abc(self.tenant, end=end, **self.filters(request))


class AbcView(AbcMixin, StockAnalysisView):
    @extend_schema(
        parameters=[*COMMON, OpenApiParameter("date_to", OpenApiTypes.DATE, description="Default: today.")],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        return super().get(request)


class AbcExportView(AbcMixin, StockAnalysisExportView):
    title = "ABC tahlil"
    file_name = "ilbi-abc-tahlil-{date}-{currency}.xlsx"
    money_totals = ("Savdo, 90 kun", "Foyda, 90 kun")

    @extend_schema(parameters=[*COMMON, OpenApiParameter("date_to", OpenApiTypes.DATE)], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        windows = report["windows"]
        names = [f"{_day(window['date_from'])}–{_day(window['date_to'])}" for window in windows]
        columns = [
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Birlik", "unit", None, False),
        ]
        for index, name in enumerate(names):
            columns.append((f"Soni {name}", lambda row, index=index: row["windows"][index]["quantity"], QUANTITY_FORMAT, False))
        columns += [
            ("Soni, 90 kun", "quantity", QUANTITY_FORMAT, False),
            ("Savdo, 90 kun", "revenue", MONEY_FORMAT, True),
            ("Foyda, 90 kun", "profit", MONEY_FORMAT, True),
            ("Soni bo‘yicha", "class_quantity", None, False),
            ("Savdo bo‘yicha", "class_revenue", None, True),
            ("Foyda bo‘yicha", "class_profit", None, True),
            ("Savdodagi ulushi", "share_revenue", PERCENT_FORMAT, True),
            ("Barqarorlik", lambda row: STABILITY_LABELS[row["stability"]["class"]], None, False),
            ("Qoldiq", "stock", QUANTITY_FORMAT, False),
            ("Necha kunga yetadi", "stock_days", "0.0", False),
        ]
        return columns

    def details(self, report):
        first, last = report["windows"][0], report["windows"][-1]
        return [("Oraliq", f"{_day(first['date_from'])} – {_day(last['date_to'])} (3 × {ABC_WINDOW_DAYS} kun)")]


# ---------------------------------------------------------------- out of stock


class OutOfStockMixin:
    kind = "oos"

    def build(self, request):
        start, end = _period(request, default_days=30, max_days=MAX_OOS_DAYS)
        return StockAnalysisService.out_of_stock(self.tenant, start=start, end=end, **self.filters(request))


class OutOfStockView(OutOfStockMixin, StockAnalysisView):
    @extend_schema(parameters=[*COMMON, *PERIOD], responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return super().get(request)


class OutOfStockExportView(OutOfStockMixin, StockAnalysisExportView):
    title = "Tugab qolgan kunlar (OOS)"
    file_name = "ilbi-tugab-qolgan-kunlar-{date}-{currency}.xlsx"
    money_totals = ("Yo‘qotilgan savdo", "Yo‘qotilgan foyda")

    @extend_schema(parameters=[*COMMON, *PERIOD], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        return [
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Birlik", "unit", None, False),
            ("Hozir qoldiq", "stock", QUANTITY_FORMAT, False),
            ("Tugagan kunlar", "out_days", INTEGER_FORMAT, False),
            ("Bor bo‘lgan kunlar", "in_stock_days", INTEGER_FORMAT, False),
            ("Davrda sotildi", "sold", QUANTITY_FORMAT, False),
            ("Kunlik o‘rtacha", "average", QUANTITY_FORMAT, False),
            ("O‘rtacha qayerdan", lambda row: BASIS_LABELS[row["average_basis"]], None, False),
            ("Yo‘qotilgan miqdor", "lost_quantity", QUANTITY_FORMAT, False),
            ("O‘rtacha narx", "price", MONEY_FORMAT, True),
            ("Bittadan foyda", "unit_profit", MONEY_FORMAT, True),
            ("Yo‘qotilgan savdo", "lost_revenue", MONEY_FORMAT, True),
            ("Yo‘qotilgan foyda", "lost_profit", MONEY_FORMAT, True),
        ]

    def details(self, report):
        return [("Davr", f"{_day(report['date_from'])} – {_day(report['date_to'])}")]


# ---------------------------------------------------------------- frozen money


class FrozenMixin:
    kind = "frozen"

    def build(self, request):
        return StockAnalysisService.frozen(self.tenant, **self.filters(request))


class FrozenView(FrozenMixin, StockAnalysisView):
    @extend_schema(parameters=COMMON, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return super().get(request)


class FrozenExportView(FrozenMixin, StockAnalysisExportView):
    title = "Muzlagan mablag‘"
    file_name = "ilbi-muzlagan-mablag-{date}-{currency}.xlsx"
    money_totals = ("Qoldiq qiymati", "Muzlagan mablag‘")

    @extend_schema(parameters=COMMON, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        return [
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Birlik", "unit", None, False),
            ("Qoldiq", "stock", QUANTITY_FORMAT, False),
            ("Kunlik o‘rtacha", "average", QUANTITY_FORMAT, False),
            ("Minimal qoldiq", "min_quantity", QUANTITY_FORMAT, False),
            ("Norma", "norm", QUANTITY_FORMAT, False),
            ("Ortiqcha", "excess", QUANTITY_FORMAT, False),
            ("Ortiqcha yetadi, kun", "excess_days", "0.0", False),
            ("Ortiqcha ulushi", "share", PERCENT_FORMAT, False),
            ("Bitta tovar asl narxi", "unit_cost", MONEY_FORMAT, True),
            ("Qoldiq qiymati", "value", MONEY_FORMAT, True),
            ("Muzlagan mablag‘", "frozen", MONEY_FORMAT, True),
        ]

    def details(self, report):
        rule = report["rule"]
        details = [("Norma qoidasi", f"{rule['history_days']} kunlik sotuv, yetkazib berish {rule['lead_days']} kun, buyurtma {rule['cover_days']} kunga")]
        totals = report["totals"]
        if "stock_value" in totals:
            share = totals["share"]
            details.append(("Butun ombor tannarxda", f"{totals['stock_value']:,.2f}".replace(",", " ")))
            details.append(("Muzlagan ulushi", "—" if share is None else f"{share * 100:.1f}%"))
        return details


# ---------------------------------------------------------------- unsold


class UnsoldMixin:
    kind = "unsold"

    def build(self, request):
        raw = request.query_params.get("days") or "30"
        try:
            days = int(raw)
        except ValueError:
            raise StockAnalysisError("Kunlar 30, 60, 90 yoki 180 bo‘lishi mumkin.") from None
        return StockAnalysisService.unsold(self.tenant, days=days, **self.filters(request))


class UnsoldView(UnsoldMixin, StockAnalysisView):
    @extend_schema(
        parameters=[*COMMON, OpenApiParameter("days", int, enum=list(UNSOLD_CHOICES), description="Default: 30.")],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        return super().get(request)


class UnsoldExportView(UnsoldMixin, StockAnalysisExportView):
    title = "Sotilmayotgan tovarlar"
    file_name = "ilbi-sotilmayotgan-tovarlar-{date}-{currency}.xlsx"
    money_totals = ("Qiymati",)

    @extend_schema(parameters=[*COMMON, OpenApiParameter("days", int, enum=list(UNSOLD_CHOICES))], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        return super().get(request)

    def columns(self, report):
        return [
            ("Tovar", "name", None, False),
            ("Kategoriya", "category", None, False),
            ("SKU", "sku", None, False),
            ("Birlik", "unit", None, False),
            ("Qoldiq", "stock", QUANTITY_FORMAT, False),
            ("Oxirgi sotuv", lambda row: _day(row["last_sale"]) or "Hech sotilmagan", None, False),
            ("Sotilmagan kunlar", "days_without_sale", INTEGER_FORMAT, False),
            ("Oxirgi kirim", lambda row: _day(row["last_intake"]), None, False),
            ("Oxirgi kirim miqdori", "last_intake_quantity", QUANTITY_FORMAT, False),
            ("Oxirgi inventarizatsiya", lambda row: _day(row["last_count"]) or "Sanalmagan", None, False),
            ("Inventarizatsiyadan beri, kun", "days_since_count", INTEGER_FORMAT, False),
            ("Bitta tovar asl narxi", "unit_cost", MONEY_FORMAT, True),
            ("Qiymati", "value", MONEY_FORMAT, True),
        ]

    def details(self, report):
        return [("Mezon", f"{report['days']} kun va undan ko‘p sotilmagan, omborda bor")]


__all__ = [
    "AbcExportView", "AbcView", "BalanceExportView", "BalanceView", "FrozenExportView", "FrozenView",
    "OutOfStockExportView", "OutOfStockView", "ReorderExportView", "ReorderView", "UnsoldExportView", "UnsoldView",
]
