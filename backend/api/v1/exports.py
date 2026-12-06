from decimal import Decimal

from django.db.models import Value
from django.db.models.functions import Coalesce
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from api.mixins import OwnerStaffOnlyAPIView
from api.permissions import HasEmployeePermission, IsOwner
from api.v1.inventory.views.stock_views import filtered_stock_queryset
from api.v1.sales.serializers import CounterpartyDueQuerySerializer, SaleListQuerySerializer
from api.v1.sales.views.sale_views import SaleListCreateView
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import (
    MAX_EXCEL_DATA_ROWS,
    MAX_EXPORT_ROWS,
    MONEY_FORMAT,
    QUANTITY_FORMAT,
    XLSX_MIME,
    excel_response,
)
from apps.catalog.models import Category
from apps.inventory.models import Stock
from apps.sales.discounts import item_discount_amount, sale_discount_amount
from apps.sales.models import Counterparty, Sale, SaleItem
from apps.sales.services.counterparty_queries import (
    DUE_SOON_DAYS,
    counterparty_business_date,
    filtered_counterparties,
)


class SalesExportQuerySerializer(serializers.Serializer):
    lines = serializers.BooleanField(required=False, help_text="1: one row per receipt line instead of per receipt.")


class SelectedRowsSerializer(serializers.Serializer):
    ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), max_length=MAX_EXPORT_ROWS, allow_empty=True
    )


class StockExportQuerySerializer(serializers.Serializer):
    scope = serializers.ChoiceField(choices=["filtered", "all"], default="filtered")
    search = serializers.CharField(required=False, allow_blank=True)
    category = serializers.IntegerField(required=False, min_value=1)
    sort = serializers.CharField(required=False)


STOCK_SORTS = {
    "name_asc": "Nomi bo‘yicha (A–Z)",
    "name_desc": "Nomi bo‘yicha (Z–A)",
    "qty_asc": "Qoldiq: kamdan ko‘pga",
    "qty_desc": "Qoldiq: ko‘pdan kamga",
    "price_asc": "Tannarx: arzondan qimmatga",
    "price_desc": "Tannarx: qimmatdan arzonga",
}
BALANCE_FILTERS = {
    "debtors": "Faqat qarzdorlar",
    "credit": "Mijoz haqqi bor (ortiqcha to‘lov)",
    "settled": "Hisob-kitob qilinganlar",
}
DUE_FILTERS = {
    "overdue": "Muddati o‘tgan",
    "today": "Muddati bugun",
    "soon": f"Muddati {DUE_SOON_DAYS} kun ichida",
    "future": "Muddati keyinroq",
    "undated": "Muddat belgilanmagan",
}
YES = {"true", "1", "yes"}


def uz_date(value):
    """"2026-12-01" or a date → "01.12.2026"; anything unreadable stays as it was typed."""
    try:
        return serializers.DateField().to_internal_value(value).strftime("%d.%m.%Y")
    except ValidationError:
        return str(value)


def period_text(date_from, date_to):
    if date_from and date_to:
        return uz_date(date_from) if str(date_from) == str(date_to) else f"{uz_date(date_from)} – {uz_date(date_to)}"
    if date_from:
        return f"{uz_date(date_from)} dan"
    return f"{uz_date(date_to)} gacha" if date_to else ""


def _name(model, tenant, value, field="name"):
    """The name behind an id from the request, never the bare id; only the shop's own rows."""
    try:
        pk = int(value)
    except (TypeError, ValueError):
        return str(value)
    found = model.objects.filter(tenant=tenant, pk=pk).values_list(field, flat=True).first()
    return found or "Topilmadi"


def export_details(request, tenant):
    """The filters a file was made with, as a person reads them: names, Uzbek labels and dates."""
    params = request.query_params
    details = []
    if params.get("search"):
        details.append(("Qidiruv", params["search"]))
    if params.get("category"):
        details.append(("Kategoriya", _name(Category, tenant, params["category"])))
    period = period_text(params.get("date_from"), params.get("date_to"))
    if period:
        details.append(("Davr", period))
    if params.get("status"):
        details.append(("Holat", dict(Sale.STATUS_CHOICES).get(params["status"], params["status"])))
    if params.get("payment_type"):
        details.append(("To‘lov turi", dict(Sale.PAYMENT_CHOICES).get(params["payment_type"], params["payment_type"])))
    if params.get("currency"):
        details.append(("Valyuta", params["currency"]))
    if params.get("counterparty_id"):
        details.append(("Mijoz / hamkor", _name(Counterparty, tenant, params["counterparty_id"])))
    if params.get("balance_status") in BALANCE_FILTERS:
        details.append(("Qarzdorlik", BALANCE_FILTERS[params["balance_status"]]))
    elif str(params.get("has_debt", "")).lower() in YES:
        details.append(("Qarzdorlik", BALANCE_FILTERS["debtors"]))
    if params.get("due_status") in DUE_FILTERS:
        details.append(("Qarz muddati", DUE_FILTERS[params["due_status"]]))
    if str(params.get("active", "")).lower() == "false":
        details.append(("Arxivdagilar", "Kiritilgan"))
    if str(params.get("b2b_only", "")).lower() in YES:
        details.append(("Savdo turi", "Faqat B2B"))
    if params.get("sort") in STOCK_SORTS:
        details.append(("Saralash", STOCK_SORTS[params["sort"]]))
    return details


def due_label(counterparty, today):
    """Where a customer's debt stands against its due date, in the words of the debts page."""
    if counterparty.debt_balance_uzs <= 0 and counterparty.debt_balance_usd <= 0:
        return "Qarzi yo‘q"
    due = counterparty.debt_due_date
    if due is None:
        return "Muddat belgilanmagan"
    if due < today:
        return f"Muddati o‘tgan ({(today - due).days} kun)"
    if due == today:
        return "Muddati bugun"
    return "Muddati yaqin" if (due - today).days <= DUE_SOON_DAYS else "Muddati keyinroq"


class SelectedExportView(OwnerStaffOnlyAPIView):
    permission_classes = [IsOwner, HasEmployeePermission]

    def selected(self, request, queryset):
        serializer = SelectedRowsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        ids = set(serializer.validated_data["ids"])
        result = queryset.filter(pk__in=ids)
        if result.count() != len(ids):
            raise ValidationError("Tanlangan qatorlar ushbu do‘konda topilmadi.")
        return result


class StockExportView(SelectedExportView):
    required_permission = "inventory.view_stock"

    @extend_schema(request=SelectedRowsSerializer, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def post(self, request):
        stock = self.selected(
            request, Stock.objects.filter(tenant=self.tenant).select_related("product_variant__product__category")
        )
        return self.export_stock(request, stock)

    @extend_schema(parameters=[StockExportQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        query = StockExportQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        all_stock = query.validated_data["scope"] == "all"
        stock = filtered_stock_queryset(self.tenant, {} if all_stock else request.query_params)
        if all_stock:
            stock = stock.order_by("product_variant__product__name", "pk")
        if stock.count() > MAX_EXCEL_DATA_ROWS:
            raise ValidationError("Excel varag‘i 1 048 575 qatorgacha sig‘adi. Filtrlar orqali alohida yuklang.")
        return self.export_stock(request, stock)

    def export_stock(self, request, stock):
        cost_allowed = PermissionService.has_permission(
            request.user, "catalog.view_cost_price", tenant=self.tenant, employee=self.employee
        )
        headers = ["Mahsulot", "Variant", "Kategoriya", "SKU", "Shtrix-kod", "Birlik", "Qoldiq", "Valyuta"]
        if cost_allowed:
            headers.append("Tannarx")
        headers += ["Mahsulot kodi", "Hamkor narxi", "Minimal narx", "Tavsiya etilgan narx", "Sotuv qiymati", "Holat"]
        if cost_allowed:
            headers.append("Tannarx qiymati")

        def rows():
            for record in stock.iterator(chunk_size=2000):
                v = record.product_variant
                row = [
                    v.product.name,
                    v.name,
                    v.product.category.name,
                    v.sku,
                    v.barcode or "",
                    v.unit,
                    record.quantity,
                    v.currency,
                ]
                if cost_allowed:
                    row.append(record.last_cost_price)
                row += [
                    v.code,
                    v.price_partner,
                    v.price_min,
                    v.price_recommended,
                    record.quantity * v.price_recommended,
                    "Faol" if v.is_active and v.product.is_active else "Arxivlangan",
                ]
                if cost_allowed:
                    row.append(record.quantity * record.last_cost_price if record.last_cost_price is not None else None)
                yield row

        amount_columns = {headers.index("Sotuv qiymati"): "Sotuv qiymati"}
        if cost_allowed:
            amount_columns[headers.index("Tannarx qiymati")] = "Tannarx qiymati"
        formats = {header: MONEY_FORMAT for header in headers if "narx" in header.lower() or "qiymati" in header}
        formats.update({"SKU": "@", "Shtrix-kod": "@", "Mahsulot kodi": "@", "Qoldiq": QUANTITY_FORMAT})
        selected = request.method == "POST"
        all_stock = not selected and request.query_params.get("scope") == "all"
        scope = (
            "Tanlangan qatorlar" if selected else "Butun ombor" if all_stock else "Joriy filtrlarga mos barcha qatorlar"
        )
        notes = [
            ("Sotuv qiymati", "Qoldiq × tavsiya etilgan sotuv narxi. Haqiqiy savdo tushumi emas."),
            ("Kiritilgan mahsulotlar", "Ombor yozuvi mavjud variantlar, jumladan nol qoldiq va arxivlanganlar."),
        ]
        if cost_allowed:
            notes.append(
                (
                    "Tannarx qiymati",
                    "Qoldiq × oxirgi tannarx. Tannarxi belgilanmagan qatorlar jamiga kirmaydi. "
                    "Partiyalar bo‘yicha baholash emas.",
                )
            )
        return excel_response(
            headers,
            rows(),
            "ilbi-ombor.xlsx",
            "Ombor",
            formats=formats,
            widths={"Mahsulot": 64, "Variant": 32, "Kategoriya": 28, "Shtrix-kod": 24},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Ombor qoldig‘i",
                "scope": scope,
                "details": [] if selected or all_stock else export_details(request, self.tenant),
                "groups": [
                    {
                        "title": "Qoldiq · o‘lchov birliklari bo‘yicha",
                        "key": 5,
                        "columns": {6: "Qoldiq"},
                        "format": QUANTITY_FORMAT,
                        "footer_label": "Qoldiq",
                    },
                    {
                        "title": "Ombor qiymati · valyutalar bo‘yicha",
                        "key": 7,
                        "columns": amount_columns,
                        "footer_label": "Ombor qiymati",
                    },
                ],
                "footer": [0, 1],
                "notes": notes,
            },
        )


class CounterpartyExportView(SelectedExportView):
    required_permission = "sales.manage_counterparty"

    @extend_schema(request=SelectedRowsSerializer, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def post(self, request):
        entries = self.selected(request, Counterparty.objects.filter(tenant=self.tenant))
        return self.export_rows(request, entries)

    @extend_schema(parameters=[CounterpartyDueQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        query = CounterpartyDueQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        entries = filtered_counterparties(self.tenant, request.query_params)
        if entries.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport hajmi oshdi. Filtrni toraytiring.")
        return self.export_rows(request, entries)

    def export_rows(self, request, entries):
        today = counterparty_business_date()

        def limit(counterparty):
            try:
                return counterparty.debt_limit.limit_uzs
            except Counterparty.debt_limit.RelatedObjectDoesNotExist:
                return "Cheklanmagan"

        rows = (
            [
                c.name,
                c.phone_number,
                c.debt_balance_uzs,
                c.debt_balance_usd,
                c.debt_due_date,
                due_label(c, today),
                limit(c),
                c.note,
            ]
            for c in entries.select_related("debt_limit").order_by("name", "pk").iterator(chunk_size=2000)
        )
        return excel_response(
            [
                "Mijoz / hamkor",
                "Telefon",
                "Qarz UZS",
                "Qarz USD",
                "Qarz muddati",
                "Muddat holati",
                "Nasiya limiti UZS",
                "Izoh",
            ],
            rows,
            "ilbi-qarzlar.xlsx",
            "Qarzdorlik",
            formats={
                "Telefon": "@",
                "Qarz UZS": MONEY_FORMAT,
                "Qarz USD": MONEY_FORMAT,
                "Qarz muddati": "dd.mm.yyyy",
                "Nasiya limiti UZS": MONEY_FORMAT,
            },
            widths={"Mijoz / hamkor": 34, "Telefon": 22, "Muddat holati": 26, "Izoh": 48},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Mijozlar qarzdorligi",
                "scope": "Tanlangan qatorlar" if request.method == "POST" else "Joriy filtrlarga mos barcha qatorlar",
                "details": export_details(request, self.tenant) if request.method == "GET" else [],
                "groups": [{"title": "Qarzdorlik jamlanmasi", "columns": {2: "Qarz UZS", 3: "Qarz USD"}}],
                "footer": [0],
                "notes": [
                    (
                        "Balans",
                        "Musbat summa — mijoz qarzi; manfiy summa — mijoz foydasiga balans. Jami — sof balans.",
                    ),
                    (
                        "Muddat holati",
                        f"Qarz muddati bugungi kun bilan solishtiriladi; “Muddati yaqin” — {DUE_SOON_DAYS} kun ichida.",
                    ),
                    ("Nasiya limiti", "Mijozga so‘mda berilishi mumkin bo‘lgan eng ko‘p nasiya. 0 — nasiya berilmaydi."),
                ],
            },
        )


class SalesExportView(SaleListCreateView):
    permission_classes = [IsOwner, HasEmployeePermission]
    http_method_names = ["get", "head", "options"]

    @extend_schema(
        parameters=[SaleListQuerySerializer, SalesExportQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY}
    )
    def get(self, request):
        sales = self.get_queryset(request)
        if request.query_params.get("lines") in YES:
            return self.lines(request, sales)
        if sales.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")
        rows = (
            [
                s.receipt_number,
                s.created_at,
                s.sold_by.get_full_name() or s.sold_by.username,
                s.counterparty.name if s.counterparty_id else "Oddiy xaridor",
                s.get_payment_type_display(),
                s.get_status_display(),
                s.currency,
                s.discount or Decimal("0"),
                s.total_amount,
                s.refunded_amount,
                s.net_amount,
            ]
            for s in sales.prefetch_related(None)
            .annotate(discount=sale_discount_amount())
            .order_by("-created_at", "-pk")
            .iterator(chunk_size=2000)
        )
        money = ["Chegirma", "Chek summasi", "Qaytarilgan", "Sof summa"]
        return excel_response(
            [
                "Chek",
                "Vaqt (Toshkent)",
                "Sotuvchi",
                "Mijoz / hamkor",
                "To‘lov",
                "Holat",
                "Valyuta",
                *money,
            ],
            rows,
            "ilbi-savdolar.xlsx",
            "Savdolar",
            formats={"Chek": "@", **{column: MONEY_FORMAT for column in money}},
            widths={"Chek": 25, "Vaqt (Toshkent)": 22, "Sotuvchi": 26, "Mijoz / hamkor": 30, "Holat": 26},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Savdolar",
                "scope": "Joriy filtrlarga mos barcha savdolar",
                "details": export_details(request, self.tenant),
                "groups": [
                    {
                        "title": "Savdolar · valyutalar bo‘yicha",
                        "key": 6,
                        "columns": {7: "Chegirma", 8: "Chek summasi", 9: "Qaytarilgan", 10: "Sof summa"},
                    }
                ],
                "footer": [0],
                "notes": [
                    (
                        "Hisoblash",
                        "Jamlar fayldagi barcha savdolarni holatidan qat’i nazar qamraydi. "
                        "Sof summa = chek summasi − qaytarilgan summa.",
                    ),
                    ("Chek summasi", "Mijoz to‘lagan summa: chegirmadan keyin."),
                    ("Chegirma", "Chekdagi tovar va chek chegirmalari jami; chegirmasiz chekda 0."),
                ],
            },
        )

    def lines(self, request, sales):
        """One row per receipt line: what was sold, how many came back, the discount and the sum."""
        items = (
            SaleItem.objects.filter(sale__in=sales.prefetch_related(None).order_by().values("pk"))
            .select_related("sale__sold_by", "sale__counterparty", "product_variant__product")
            .annotate(discount=Coalesce(item_discount_amount(), Value(Decimal("0"))))
            .order_by("-sale__created_at", "-sale_id", "pk")
        )
        if items.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")

        def row(item):
            sale, variant, snapshot = item.sale, item.product_variant, item.product_snapshot or {}
            return [
                sale.receipt_number,
                sale.created_at,
                sale.sold_by.get_full_name() or sale.sold_by.username,
                sale.counterparty.name if sale.counterparty_id else "Oddiy xaridor",
                sale.get_payment_type_display(),
                sale.get_status_display(),
                snapshot.get("product_name") or variant.product.name,
                snapshot.get("product_variant_name") or variant.name,
                snapshot.get("product_sku") or variant.sku,
                snapshot.get("unit") or variant.unit,
                item.quantity,
                item.voided_quantity,
                item.unit_price,
                item.discount,
                item.total_price,
                sale.currency,
            ]

        quantities = ["Miqdor", "Qaytarildi"]
        money = ["Narx", "Chegirma", "Summa"]
        return excel_response(
            ["Chek", "Vaqt (Toshkent)", "Sotuvchi", "Mijoz / hamkor", "To‘lov", "Holat", "Tovar", "Variant", "SKU",
             "Birlik", *quantities, *money, "Valyuta"],
            (row(item) for item in items.iterator(chunk_size=2000)),
            "ilbi-savdolar-tovarlar.xlsx",
            "Savdolar (tovarlar)",
            formats={"Chek": "@", **dict.fromkeys(quantities, QUANTITY_FORMAT), **dict.fromkeys(money, MONEY_FORMAT)},
            widths={"Chek": 25, "Vaqt (Toshkent)": 22, "Sotuvchi": 24, "Mijoz / hamkor": 26, "Holat": 24, "Tovar": 30},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Savdolar: tovarlar bilan",
                "scope": "Joriy filtrlarga mos savdolarning har bir qatori",
                "details": export_details(request, self.tenant),
                "groups": [{"title": "Qatorlar · valyutalar bo‘yicha", "key": 15, "columns": {13: "Chegirma", 14: "Summa"}}],
                "footer": [0],
                "notes": [
                    ("Qator", "Chekdagi bitta tovar: nomi, varianti va birligi sotuv paytidagidek."),
                    ("Summa", "Qator summasi chegirmadan keyin. Qaytarilgan miqdor alohida ustunda."),
                    ("Chegirma", "Shu qatorga tushgan tovar va chek chegirmasi."),
                ],
            },
        )
