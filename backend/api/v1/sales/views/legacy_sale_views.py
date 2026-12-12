"""Eski savdolar: the read-only archive of receipts brought over from the shop's previous till program.

The list, its totals and its Excel file share one filter (search in receipt number, customer,
cashier, line names and barcodes; one customer by name; currency; receipts with a return; the
date_from–date_to Tashkent days of the sale). Only the shop's owner or deputy adds receipts to the archive.
"""

from django.db.models import Count, Max, Min, Q, Sum
from django.db.models.functions import Lower, Trim
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import get_object_or_404
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.query_params import day_range
from api.v1.exports import export_details
from apps.core.spreadsheets import MAX_EXPORT_ROWS, MONEY_FORMAT, XLSX_MIME, excel_response
from apps.sales.models import LegacySale
from apps.sales.services.legacy_sale_service import LegacySaleImportService

from ._base import SalesAPIView

CURRENCIES = ("UZS", "USD")


class LegacySaleQuerySerializer(serializers.Serializer):
    search = serializers.CharField(required=False, allow_blank=True, max_length=100,
                                   help_text="Receipt number, customer, cashier, product name or barcode.")
    currency = serializers.ChoiceField(choices=list(CURRENCIES), required=False, allow_blank=True)
    returned = serializers.BooleanField(required=False, help_text="true: only receipts with a return.")
    date_from = serializers.DateField(required=False, help_text="First Tashkent day of the sales (YYYY-MM-DD).")
    date_to = serializers.DateField(required=False, help_text="Last Tashkent day of the sales (YYYY-MM-DD).")
    customer = serializers.CharField(required=False, allow_blank=True, max_length=150,
                                     help_text="Only this customer's receipts: the name as the old program wrote it.")


class LegacySaleListSerializer(serializers.ModelSerializer):
    items_count = serializers.SerializerMethodField()

    class Meta:
        model = LegacySale
        fields = [
            "id", "number", "sold_at", "cashier", "customer", "cashbox", "shift", "currency",
            "total", "discount", "returned_amount", "items_count",
        ]
        read_only_fields = fields

    def get_items_count(self, obj) -> int:
        return len(obj.items or [])


class LegacySaleDetailSerializer(LegacySaleListSerializer):
    class Meta(LegacySaleListSerializer.Meta):
        fields = [*LegacySaleListSerializer.Meta.fields, "source_id", "items", "payments", "note", "imported_at"]
        read_only_fields = fields


class LegacySaleImportSerializer(serializers.Serializer):
    receipts = serializers.ListField(child=serializers.DictField(), allow_empty=False)


def filtered_legacy_sales(tenant, params):
    sales = LegacySale.objects.filter(tenant=tenant)
    search = (params.get("search") or "").strip().lower()
    for word in search.split()[:5]:
        sales = sales.filter(search_text__contains=word)
    customer = (params.get("customer") or "").strip()
    if customer:
        # The old program kept the customer's name only; a customer card opens their receipts by it.
        sales = sales.annotate(customer_name=Lower(Trim("customer"))).filter(customer_name=customer.lower())
    if params.get("currency") in CURRENCIES:
        sales = sales.filter(currency=params["currency"])
    if str(params.get("returned", "")).lower() in ("true", "1"):
        sales = sales.filter(returned_amount__gt=0)
    date_from, date_to = day_range(params)
    if date_from:
        sales = sales.filter(sold_at__date__gte=date_from)
    if date_to:
        sales = sales.filter(sold_at__date__lte=date_to)
    return sales.order_by("-sold_at", "-pk")


def money(value):
    return f"{value or 0:.2f}"


def legacy_summary(sales):
    rows = sales.order_by().values("currency").annotate(
        receipts=Count("pk"), total=Sum("total"), returned=Sum("returned_amount"),
        returns=Count("pk", filter=Q(returned_amount__gt=0)),
    )
    found = {row["currency"]: row for row in rows}
    totals = [
        {
            "currency": currency,
            "count": found[currency]["receipts"],
            "total": money(found[currency]["total"]),
            "returned": money(found[currency]["returned"]),
            "returns_count": found[currency]["returns"],
        }
        for currency in CURRENCIES
        if currency in found
    ]
    first_last = sales.order_by().aggregate(first=Min("sold_at"), last=Max("sold_at"))
    return {"count": sum(total["count"] for total in totals), "totals": totals, **first_last}


class LegacySaleListView(SalesAPIView):
    """A page of the archive, newest first, with totals of the whole filter."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "sales.view_sale"}
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[LegacySaleQuerySerializer], responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        LegacySaleQuerySerializer(data=request.query_params).is_valid(raise_exception=True)
        sales = filtered_legacy_sales(self.tenant, request.query_params)
        paginator = StandardResultsSetPagination()
        rows = paginator.paginate_queryset(sales, request)
        response = paginator.get_paginated_response(LegacySaleListSerializer(rows, many=True).data)
        response.data["summary"] = legacy_summary(sales)
        return response


class LegacySaleDetailView(SalesAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "sales.view_sale"}
    http_method_names = ["get", "head", "options"]

    @extend_schema(responses={200: LegacySaleDetailSerializer})
    def get(self, request, pk):
        sale = get_object_or_404(LegacySale, pk=pk, tenant=self.tenant)
        return Response(LegacySaleDetailSerializer(sale).data)


class LegacySaleImportView(SalesAPIView):
    """Adds receipts to the archive (owner or deputy); receipts already there are skipped."""

    permission_classes = [IsOwnerOrDeputy]
    http_method_names = ["post", "options"]

    @extend_schema(request=LegacySaleImportSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request):
        serializer = LegacySaleImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        result = LegacySaleImportService.import_receipts(
            tenant=self.tenant, user=request.user, receipts=serializer.validated_data["receipts"], request=request
        )
        return Response(result, status=status.HTTP_201_CREATED)


class LegacySaleExportView(SalesAPIView):
    """The archive in Excel: one row per receipt line, with the receipt's number, date and people."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "sales.view_sale"
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=[LegacySaleQuerySerializer], responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        LegacySaleQuerySerializer(data=request.query_params).is_valid(raise_exception=True)
        sales = filtered_legacy_sales(self.tenant, request.query_params)
        lines = sum(len(items or []) or 1 for items in sales.values_list("items", flat=True))
        if lines > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")

        def rows():
            for sale in sales.iterator(chunk_size=1000):
                head = [sale.sold_at, sale.number, sale.cashier, sale.customer]
                if not sale.items:
                    yield [*head, "", "", "", None, None, None, sale.total, sale.currency, sale.returned_amount]
                    continue
                for item in sale.items:
                    yield [
                        *head,
                        item.get("name", ""),
                        item.get("barcode", ""),
                        item.get("unit", ""),
                        float(item.get("quantity") or 0),
                        float(item.get("price") or 0),
                        float(item.get("discount") or 0),
                        float(item.get("total") or 0),
                        item.get("currency") or sale.currency,
                        float(item.get("returned_quantity") or 0),
                    ]

        return excel_response(
            ["Sana (Toshkent)", "Chek raqami", "Kassir", "Mijoz", "Tovar", "Shtrix-kod", "Birlik", "Miqdor",
             "Narx", "Chegirma", "Summa", "Valyuta", "Qaytarilgan miqdor"],
            rows(),
            "ilbi-eski-savdolar.xlsx",
            "Eski savdolar",
            formats={"Chek raqami": "@", "Shtrix-kod": "@", "Narx": MONEY_FORMAT, "Chegirma": MONEY_FORMAT,
                     "Summa": MONEY_FORMAT},
            widths={"Sana (Toshkent)": 20, "Chek raqami": 16, "Kassir": 22, "Mijoz": 26, "Tovar": 40,
                    "Shtrix-kod": 16, "Qaytarilgan miqdor": 12},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Eski savdolar (oldingi dasturdan ko‘chirilgan cheklar)",
                "scope": "Joriy filtrlarga mos barcha cheklar, har tovar qatori alohida",
                "details": export_details(request, self.tenant),
                "groups": [{"title": "Summa · valyutalar bo‘yicha", "key": 11, "columns": {10: "Summa"}}],
                "footer": [0],
            },
        )
