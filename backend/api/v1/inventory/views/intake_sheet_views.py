"""«Tovar qabul qilish» (v2.2.1): the receiving sheet's Excel template and file import.

The import only reads the file and answers with lines for the sheet; the intake document is
saved by the usual documents API. See ``apps.inventory.services.intake_sheet_service``.
"""

from drf_spectacular.utils import OpenApiTypes, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from api.permissions import HasEmployeePermission
from api.v1.catalog.serializers import ProductVariantOutputSerializer
from apps.accounts.services.permission_service import PermissionService
from apps.catalog import wholesale
from apps.catalog.models import ProductVariant
from apps.core.spreadsheets import MONEY_FORMAT, QUANTITY_FORMAT, XLSX_MIME, excel_response, read_import_file
from apps.inventory.models import Stock
from apps.inventory.services import intake_sheet_service as sheet
from apps.inventory.services.document_service import MAX_LINES

from ._base import InventoryAPIView

INTAKE_PERMISSION = "inventory.add_stock_intake"
COST_PERMISSION = "catalog.view_cost_price"
PRICE_PERMISSION = "catalog.change_product"


class IntakeSheetFileSerializer(serializers.Serializer):
    file = serializers.FileField()


class _IntakeSheetView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = INTAKE_PERMISSION

    def allowed(self, code):
        return PermissionService.has_permission(self.request.user, code, tenant=self.tenant, employee=self.employee)

    def columns(self):
        prices = self.allowed(PRICE_PERMISSION)
        return sheet.allowed_columns(
            cost=self.allowed(COST_PERMISSION),
            prices=prices,
            wholesale2=prices and wholesale.can_see(self.request),
        )


class IntakeSheetTemplateView(_IntakeSheetView):
    """GET an empty Excel sheet to fill with a delivery and import into «Tovar qabul qilish»."""

    http_method_names = ["get", "head", "options"]

    @extend_schema(responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        columns = self.columns()
        headers = sheet.template_headers(columns)
        formats = {"Shtrix-kod": "@", "SKU": "@", "Soni": QUANTITY_FORMAT, "Partiya kodi": "@"}
        for field in ("cost_price", *sheet.PRICE_FIELDS):
            if field in columns:
                formats[sheet.COLUMN_TITLES[field]] = MONEY_FORMAT
        return excel_response(
            headers,
            iter(()),
            "ilbi-tovar-qabul-shablon.xlsx",
            "Tovar qabul",
            formats=formats,
            widths={"Shtrix-kod": 22, "Mahsulot (ixtiyoriy)": 40, "Yaroqlilik muddati": 18, "Izoh": 30},
        )


class IntakeSheetImportView(_IntakeSheetView):
    """POST an Excel or CSV file of a delivery; answers with the sheet's lines. Writes nothing."""

    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        request={"multipart/form-data": IntakeSheetFileSerializer},
        responses={
            200: inline_serializer(
                "IntakeSheetImported",
                {
                    "lines": serializers.ListField(child=serializers.DictField()),
                },
            )
        },
    )
    def post(self, request):
        serializer = IntakeSheetFileSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        columns = self.columns()
        rows = read_import_file(serializer.validated_data["file"], max_rows=MAX_LINES)
        try:
            lines = sheet.read_rows(self.tenant, rows, columns=columns)
        except sheet.IntakeSheetImportError as exc:
            return Response({"detail": str(exc), "rows": exc.rows[:100]}, status=status.HTTP_400_BAD_REQUEST)
        ids = {line["variant_id"] for line in lines}
        variants = (
            ProductVariant.objects.filter(tenant=self.tenant, pk__in=ids)
            .select_related("product__category", "stock")
            .in_bulk()
        )
        rendered = {
            pk: ProductVariantOutputSerializer(variant, context={"request": request}).data
            for pk, variant in variants.items()
        }
        cost = "cost_price" in columns
        if cost:
            last_costs = dict(
                Stock.objects.filter(tenant=self.tenant, product_variant_id__in=ids).values_list(
                    "product_variant_id", "last_cost_price"
                )
            )
        show_wholesale2 = wholesale.can_see(request)
        answer = []
        for line in lines:
            variant = dict(rendered[line["variant_id"]])
            # Ulgurji 2 is not even named for a person without its permission.
            if not show_wholesale2:
                variant.pop(wholesale.FIELD, None)
            # Only the person who may see the cost gets the last purchase price.
            if cost and last_costs.get(line["variant_id"]) is not None:
                variant["last_cost_price"] = str(last_costs[line["variant_id"]])
            item = {"row": line["row"], "variant": variant, "quantity": sheet.plain(line["quantity"])}
            for field in ("cost_price", *sheet.PRICE_FIELDS, "batch_code", "expires_on", "note"):
                if field in line and line[field] not in (None, ""):
                    item[field] = sheet.plain(line[field])
            answer.append(item)
        return Response({"lines": answer})
