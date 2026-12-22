from decimal import Decimal

from django.db.models import Count, Value
from django.db.models.functions import Coalesce
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from api.mixins import OwnerStaffOnlyAPIView
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.v1.inventory.views.movement_views import filtered_movements
from api.v1.inventory.views.stock_views import filtered_stock_queryset
from api.v1.sales.serializers import CounterpartyDueQuerySerializer, SaleListQuerySerializer
from api.v1.sales.views.sale_views import SaleListCreateView
from apps.accounts.services.deputy_service import acting_name
from apps.accounts.services.permission_service import PermissionService
from apps.catalog.models import Category, ProductVariant
from apps.core.spreadsheets import (
    INTEGER_FORMAT,
    MAX_EXCEL_DATA_ROWS,
    MAX_EXPORT_ROWS,
    MONEY_FORMAT,
    QUANTITY_FORMAT,
    XLSX_MIME,
    excel_response,
)
from apps.inventory.models import Stock, StockMovement
from apps.sales import payments
from apps.sales.discounts import item_discount_amount, sale_discount_amount
from apps.sales.models import Counterparty, Sale, SaleItem
from apps.sales.promotions import item_promotion_amount, sale_promotion_amount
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
    "price_asc": "Asl narx: arzondan qimmatga",
    "price_desc": "Asl narx: qimmatdan arzonga",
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
# Movement kinds as people say them (the model's own labels say "tenant" and "transfer").
MOVEMENT_LABELS = {
    StockMovement.TYPE_KIRIM: "Kirim",
    StockMovement.TYPE_SOTUV: "Sotuv",
    StockMovement.TYPE_MIJOZ_QAYTARDI: "Mijoz qaytardi",
    StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH: "Ta’minotchiga qaytarildi",
    StockMovement.TYPE_ISROFGARCHILIK: "Hisobdan chiqarildi (isrof)",
    StockMovement.TYPE_TUZATISH: "Tuzatish",
    StockMovement.TYPE_SALE_RESTORE: "Sotuv bekor qilindi (qaytdi)",
    StockMovement.TYPE_TENANT_TRANSFER_OUT: "Boshqa do‘konga o‘tkazildi",
    StockMovement.TYPE_TENANT_TRANSFER_IN: "Boshqa do‘kondan keldi",
    StockMovement.TYPE_TENANT_TRANSFER_RETURN_OUT: "O‘tkazma qaytarildi (chiqim)",
    StockMovement.TYPE_TENANT_TRANSFER_RETURN_IN: "O‘tkazma qaytdi (kirim)",
    StockMovement.TYPE_BUNDLE_OUT: "To‘plamga ishlatildi",
    StockMovement.TYPE_BUNDLE_IN: "To‘plamdan olindi",
}
MOVEMENT_PRESETS = {"today": "Bugun", "yesterday": "Kecha", "week": "Oxirgi 7 kun", "month": "Shu oy"}


def card_columns(variant):
    """Artikul and PLU from the product card (F-28, F-07); blanks when the variant has none."""
    try:
        card = variant.card
    except Exception:  # noqa: BLE001 - RelatedObjectDoesNotExist
        return ["", None]
    return [card.article, card.plu if card.is_weighted else None]


def person_name(user):
    """A staff member as the pages name them: full name, else login, else phone."""
    full = " ".join(part for part in (user.first_name, user.last_name) if part).strip()
    return full or user.username or user.phone_number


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
    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]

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
        stock = stock.select_related("product_variant__card").prefetch_related("product_variant__extra_barcodes")
        from apps.catalog import wholesale

        wholesale2_allowed = wholesale.user_may(request.user, self.tenant, self.employee)
        headers = ["Mahsulot", "Variant", "Kategoriya", "SKU", "Shtrix-kod", "Birlik", "Qoldiq", "Valyuta"]
        # The owner's four prices: Asl narx and Ulgurji 2 only for those who may see them.
        if cost_allowed:
            headers.append("Asl narx")
        if wholesale2_allowed:
            headers.append("Ulgurji 2")
        headers += ["Ulgurji 1", "Sotuv narxi", "Sotuv qiymati", "Holat"]
        if cost_allowed:
            headers.append("Asl narx qiymati")
        # F-28, F-07: last, so the columns people already know keep their places.
        headers += ["Qo‘shimcha shtrix-kodlar", "Artikul", "PLU"]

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
                if wholesale2_allowed:
                    row.append(v.price_min if v.price_min > 0 else None)
                row += [
                    v.price_partner,
                    v.price_recommended,
                    record.quantity * v.price_recommended,
                    "Faol" if v.is_active and v.product.is_active else "Arxivlangan",
                ]
                if cost_allowed:
                    row.append(record.quantity * record.last_cost_price if record.last_cost_price is not None else None)
                row += [", ".join(extra.barcode for extra in v.extra_barcodes.all()), *card_columns(v)]
                yield row

        amount_columns = {headers.index("Sotuv qiymati"): "Sotuv qiymati"}
        if cost_allowed:
            amount_columns[headers.index("Asl narx qiymati")] = "Asl narx qiymati"
        formats = {
            header: MONEY_FORMAT
            for header in headers if "narx" in header.lower() or "qiymati" in header or header.startswith("Ulgurji")
        }
        formats.update({
            "SKU": "@", "Shtrix-kod": "@", "Qo‘shimcha shtrix-kodlar": "@", "Artikul": "@",
            "Qoldiq": QUANTITY_FORMAT,
        })
        selected = request.method == "POST"
        all_stock = not selected and request.query_params.get("scope") == "all"
        scope = (
            "Tanlangan qatorlar" if selected else "Butun ombor" if all_stock else "Joriy filtrlarga mos barcha qatorlar"
        )
        notes = [
            ("Sotuv qiymati", "Qoldiq × sotuv narxi. Haqiqiy savdo tushumi emas."),
            ("Kiritilgan mahsulotlar", "Ombor yozuvi mavjud variantlar, jumladan nol qoldiq va arxivlanganlar."),
        ]
        if cost_allowed:
            notes.append(
                (
                    "Asl narx qiymati",
                    "Qoldiq × oxirgi asl narx. Asl narxi belgilanmagan qatorlar jamiga kirmaydi. "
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
                        "key": headers.index("Birlik"),
                        "columns": {headers.index("Qoldiq"): "Qoldiq"},
                        "format": QUANTITY_FORMAT,
                        "footer_label": "Qoldiq",
                    },
                    {
                        "title": "Ombor qiymati · valyutalar bo‘yicha",
                        "key": headers.index("Valyuta"),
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
                c.phone_number_2,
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
                "Telefon 2",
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
                "Telefon 2": "@",
                "Qarz UZS": MONEY_FORMAT,
                "Qarz USD": MONEY_FORMAT,
                "Qarz muddati": "dd.mm.yyyy",
                "Nasiya limiti UZS": MONEY_FORMAT,
            },
            widths={"Mijoz / hamkor": 34, "Telefon": 22, "Telefon 2": 22, "Muddat holati": 26, "Izoh": 48},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Mijozlar qarzdorligi",
                "scope": "Tanlangan qatorlar" if request.method == "POST" else "Joriy filtrlarga mos barcha qatorlar",
                "details": export_details(request, self.tenant) if request.method == "GET" else [],
                "groups": [{"title": "Qarzdorlik jamlanmasi", "columns": {3: "Qarz UZS", 4: "Qarz USD"}}],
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
    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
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
                acting_name(s.sold_by, s.tenant_id, s.created_at),
                s.counterparty.name if s.counterparty_id else "Oddiy xaridor",
                payments.label(s),
                s.get_status_display(),
                s.currency,
                s.discount or Decimal("0"),
                s.promotion or Decimal("0"),
                s.bonus or Decimal("0"),
                s.total_amount,
                s.refunded_amount,
                s.net_amount,
            ]
            for s in sales.prefetch_related(None)
            .annotate(
                discount=sale_discount_amount(), promotion=sale_promotion_amount(),
                bonus=payments.part_amount(payments.BONUS),
            )
            .order_by("-created_at", "-pk")
            .iterator(chunk_size=2000)
        )
        money = ["Chegirma", "Aksiya", "Bonus bilan", "Chek summasi", "Qaytarilgan", "Sof summa"]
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
            widths={"Chek": 25, "Vaqt (Toshkent)": 22, "Sotuvchi": 26, "Mijoz / hamkor": 30, "To‘lov": 34, "Holat": 26},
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
                        "columns": {7: "Chegirma", 8: "Aksiya", 9: "Bonus bilan", 10: "Chek summasi",
                                    11: "Qaytarilgan", 12: "Sof summa"},
                    }
                ],
                "footer": [0],
                "notes": [
                    (
                        "Hisoblash",
                        "Jamlar fayldagi barcha savdolarni holatidan qat’i nazar qamraydi. "
                        "Sof summa = chek summasi − qaytarilgan summa.",
                    ),
                    ("Chek summasi", "Mijoz to‘lagan summa: aksiya va chegirmadan keyin."),
                    ("Chegirma", "Chekdagi tovar va chek chegirmalari jami; chegirmasiz chekda 0."),
                    ("Aksiya", "Aksiyalar tushirgan summa: sovg‘a tovarlar narxi va foizli aksiyalar; aksiyasiz chekda 0."),
                    ("Bonus bilan", "Chekning mijoz bonus ballari bilan to‘langan qismi; ballarsiz chekda 0."),
                ],
            },
        )

    def lines(self, request, sales):
        """One row per receipt line: what was sold, how many came back, the discount and the sum."""
        items = (
            SaleItem.objects.filter(sale__in=sales.prefetch_related(None).order_by().values("pk"))
            .select_related("sale__sold_by", "sale__counterparty", "product_variant__product")
            .annotate(
                discount=Coalesce(item_discount_amount(), Value(Decimal("0"))),
                promotion=Coalesce(item_promotion_amount(), Value(Decimal("0"))),
            )
            .order_by("-sale__created_at", "-sale_id", "pk")
        )
        if items.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")

        def row(item):
            sale, variant, snapshot = item.sale, item.product_variant, item.product_snapshot or {}
            return [
                sale.receipt_number,
                sale.created_at,
                acting_name(sale.sold_by, sale.tenant_id, sale.created_at),
                sale.counterparty.name if sale.counterparty_id else "Oddiy xaridor",
                payments.label(sale),
                sale.get_status_display(),
                snapshot.get("product_name") or variant.product.name,
                snapshot.get("product_variant_name") or variant.name,
                snapshot.get("product_sku") or variant.sku,
                snapshot.get("unit") or variant.unit,
                item.quantity,
                item.voided_quantity,
                item.unit_price,
                item.discount,
                item.promotion,
                item.total_price,
                sale.currency,
            ]

        quantities = ["Miqdor", "Qaytarildi"]
        money = ["Narx", "Chegirma", "Aksiya", "Summa"]
        return excel_response(
            ["Chek", "Vaqt (Toshkent)", "Sotuvchi", "Mijoz / hamkor", "To‘lov", "Holat", "Tovar", "Variant", "SKU",
             "Birlik", *quantities, *money, "Valyuta"],
            (row(item) for item in items.iterator(chunk_size=2000)),
            "ilbi-savdolar-tovarlar.xlsx",
            "Savdolar (tovarlar)",
            formats={"Chek": "@", **dict.fromkeys(quantities, QUANTITY_FORMAT), **dict.fromkeys(money, MONEY_FORMAT)},
            widths={"Chek": 25, "Vaqt (Toshkent)": 22, "Sotuvchi": 24, "Mijoz / hamkor": 26, "To‘lov": 34, "Holat": 24, "Tovar": 30},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Savdolar: tovarlar bilan",
                "scope": "Joriy filtrlarga mos savdolarning har bir qatori",
                "details": export_details(request, self.tenant),
                "groups": [{
                    "title": "Qatorlar · valyutalar bo‘yicha", "key": 16, "columns": {13: "Chegirma", 14: "Aksiya", 15: "Summa"},
                }],
                "footer": [0],
                "notes": [
                    ("Qator", "Chekdagi bitta tovar: nomi, varianti va birligi sotuv paytidagidek."),
                    ("Summa", "Qator summasi aksiya va chegirmadan keyin. Qaytarilgan miqdor alohida ustunda."),
                    ("Chegirma", "Shu qatorga tushgan tovar va chek chegirmasi."),
                    ("Aksiya", "Shu qatorga aksiya tushirgan summa (sovg‘a tovar yoki foizli aksiya)."),
                ],
            },
        )


class MovementExportQuerySerializer(serializers.Serializer):
    product_variant_id = serializers.IntegerField(required=False, min_value=1)
    search = serializers.CharField(required=False, allow_blank=True)
    type = serializers.ChoiceField(choices=["all", *MOVEMENT_LABELS], required=False)
    date = serializers.ChoiceField(choices=["all", *MOVEMENT_PRESETS], required=False)
    date_from = serializers.DateField(required=False, help_text="First shop day (YYYY-MM-DD).")
    date_to = serializers.DateField(required=False, help_text="Last shop day (YYYY-MM-DD).")


class StockMovementExportView(OwnerStaffOnlyAPIView):
    """Ombor harakatlari Excelda: harakatlar ro‘yxatining filtrlari bo‘yicha."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "inventory.view_stock"
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[MovementExportQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        MovementExportQuerySerializer(data=request.query_params).is_valid(raise_exception=True)
        params = request.query_params
        movements = filtered_movements(self.tenant, params).select_related("sale")
        if movements.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")
        kinds = movements.order_by().values("type").annotate(rows=Count("pk")).order_by("-rows", "type")

        def row(movement):
            variant = movement.product_variant
            incoming = movement.direction == StockMovement.DIRECTION_IN
            cost = movement.cost_price if movement.type == StockMovement.TYPE_KIRIM else None
            return [
                movement.created_at,
                MOVEMENT_LABELS.get(movement.type, movement.get_type_display()),
                variant.product.name,
                variant.name,
                variant.sku,
                variant.unit,
                movement.quantity if incoming else None,
                None if incoming else movement.quantity,
                cost,
                movement.quantity * cost if cost is not None else None,
                variant.currency,
                movement.supplier,
                movement.sale.receipt_number if movement.sale_id else "",
                movement.note,
                person_name(movement.created_by),
            ]

        details = export_details(request, self.tenant)
        if params.get("product_variant_id"):
            variant = ProductVariant.objects.filter(tenant=self.tenant, pk=params["product_variant_id"]).select_related(
                "product",
            ).first()
            details.insert(0, ("Tovar", f"{variant.product.name} ({variant.name})" if variant else "Topilmadi"))
        if params.get("type") in MOVEMENT_LABELS:
            details.append(("Harakat turi", MOVEMENT_LABELS[params["type"]]))
        if params.get("date") in MOVEMENT_PRESETS and not (params.get("date_from") or params.get("date_to")):
            details.append(("Davr", MOVEMENT_PRESETS[params["date"]]))
        quantities = ["Kirdi", "Chiqdi"]
        return excel_response(
            ["Vaqt (Toshkent)", "Harakat", "Tovar", "Variant", "SKU", "Birlik", *quantities, "Asl narx", "Kirim summasi",
             "Valyuta", "Ta’minotchi", "Chek", "Izoh", "Xodim"],
            (row(movement) for movement in movements.iterator(chunk_size=2000)),
            "ilbi-ombor-harakatlari.xlsx",
            "Ombor harakatlari",
            formats={"SKU": "@", "Chek": "@", **dict.fromkeys(quantities, QUANTITY_FORMAT),
                     "Asl narx": MONEY_FORMAT, "Kirim summasi": MONEY_FORMAT},
            widths={"Vaqt (Toshkent)": 20, "Harakat": 26, "Tovar": 32, "Variant": 20, "Kirdi": 14, "Chiqdi": 14,
                    "Ta’minotchi": 24, "Chek": 22, "Izoh": 36, "Xodim": 22},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Ombor harakatlari",
                "scope": "Joriy filtrlarga mos barcha harakatlar",
                "details": details,
                "groups": [
                    {"title": "Kirim summasi · valyutalar bo‘yicha", "key": 10, "columns": {9: "Kirim summasi"}},
                    {"title": "Miqdor · birliklar bo‘yicha", "key": 5, "columns": {6: "Kirdi", 7: "Chiqdi"},
                     "format": QUANTITY_FORMAT, "footer_label": "Jami miqdor"},
                ],
                "footer": [0, 1],
                "sections": [{
                    "title": "Harakat turlari bo‘yicha",
                    "value_header": "Soni",
                    "format": INTEGER_FORMAT,
                    "lines": [(MOVEMENT_LABELS.get(kind["type"], kind["type"]), kind["rows"]) for kind in kinds],
                }],
                "notes": [
                    ("Kirdi, Chiqdi", "Omborga kirgan yoki chiqqan miqdor, tovar birligida."),
                    ("Asl narx", "Kirimda yozilgan bir birlik asl narxi (tannarxi); boshqa harakatlarda bo‘sh."),
                    ("Kirim summasi", "Kirdi × asl narx; jami har valyuta bo‘yicha alohida."),
                    ("Chek", "Sotuv yoki qaytarish qaysi chekka tegishli."),
                    ("Vaqt", "Harakat yozilgan vaqt (Toshkent vaqti); sana filtri shu kun bo‘yicha."),
                ],
            },
        )
