"""Counting a stocktake ("inventarizatsiya"): open counts, counted lines, the
uncounted list, zeroing what nobody found, Excel template and import.

Creating, completing, cancelling and exporting a stocktake go through the common
warehouse document endpoints. Counting needs ``inventory.count_stock`` (or
``inventory.adjust_stock``) and never changes stock; a counter without
``inventory.view_stock`` sees only what was counted, never what the system holds.
"""

from decimal import Decimal

from django.db import transaction
from django.db.models import Count, DecimalField, F, Q, Value
from django.db.models.functions import Coalesce
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, OpenApiTypes, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission
from api.v1.inventory.document_serializers import (
    OpenStocktakeSerializer,
    StocktakeCountInputSerializer,
    StocktakeImportSerializer,
    StocktakeLineSerializer,
)
from api.v1.inventory.idempotency import keyed_inventory_mutation
from apps.catalog.models import ProductVariant
from apps.core.spreadsheets import MONEY_FORMAT, QUANTITY_FORMAT, excel_response, read_import_file
from apps.inventory.models import Stock, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services import StocktakeImportError, StocktakeService, WarehouseDocumentError
from apps.inventory.services.stocktake_service import (
    MAX_STOCKTAKE_LINES,
    SYNC_COMPLETE_LIMIT,
    scope_variants,
    uncounted_stock,
)

from ._base import InventoryAPIView
from .document_views import _allowed

COUNT = ["inventory.count_stock", "inventory.adjust_stock"]
COUNT_OR_VIEW = [*COUNT, "inventory.view_stock"]
DIFFERENCES = ("all", "shortage", "surplus", "equal", "changed")
ORDERINGS = {
    "recent": ("-counted_at", "-pk"),
    "position": ("position", "pk"),
    "name": ("product_variant__product__name", "product_variant__name", "pk"),
}


class CountPagination(StandardResultsSetPagination):
    # A printed act or an export reads a whole stocktake in one page.
    page_size = 50
    max_page_size = MAX_STOCKTAKE_LINES


def stocktake_lines(document):
    return document.lines.select_related("product_variant__product__category", "counted_by", "document")


def line_context(request, view, document, lines):
    """What a line needs: current stock and last costs for a draft, and whether the
    reader may see the system's figures at all."""
    context = {"request": request, "blind": not _allowed(request, view, "inventory.view_stock")}
    if document.status == WarehouseDocument.STATUS_DRAFT:
        variant_ids = {line.product_variant_id for line in lines}
        stock = Stock.objects.filter(tenant_id=document.tenant_id, product_variant_id__in=variant_ids).values_list(
            "product_variant_id", "quantity", "last_cost_price"
        )
        context["stock_quantities"] = {variant: quantity for variant, quantity, _ in stock}
        context["stock_costs"] = {variant: cost for variant, _, cost in stock}
    return context


def render_stocktake_line(line, request, view):
    line = stocktake_lines(line.document).get(pk=line.pk)
    return StocktakeLineSerializer(line, context=line_context(request, view, line.document, [line])).data


class _StocktakeView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]

    def get_stocktake(self, document_id):
        return get_object_or_404(
            WarehouseDocument.objects.select_related("scope_supplier", "scope_category"),
            pk=document_id,
            tenant=self.tenant,
            kind=WarehouseDocument.KIND_STOCKTAKE,
        )


class OpenStocktakeListView(_StocktakeView):
    """Draft stocktakes people can count into, newest first."""

    required_permission = COUNT_OR_VIEW

    @extend_schema(responses={200: OpenStocktakeSerializer(many=True)})
    def get(self, request):
        documents = (
            WarehouseDocument.objects.filter(
                tenant=self.tenant, kind=WarehouseDocument.KIND_STOCKTAKE, status=WarehouseDocument.STATUS_DRAFT
            )
            .select_related("scope_category", "created_by")
            .annotate(lines_count=Count("lines"))
            .order_by("-created_at", "-pk")[:50]
        )
        return Response(OpenStocktakeSerializer(documents, many=True).data)


class StocktakeCountListView(_StocktakeView):
    """GET the counted lines page by page; POST one count (a scan adds, a typed
    quantity replaces). A keyed POST is replay-safe: a repeated scan is not added twice."""

    permission_map = {"GET": COUNT_OR_VIEW, "POST": COUNT}

    @extend_schema(
        parameters=[
            OpenApiParameter("search", OpenApiTypes.STR, description="Nomi, SKU yoki shtrix-kod"),
            OpenApiParameter("difference", OpenApiTypes.STR, enum=list(DIFFERENCES)),
            OpenApiParameter("ordering", OpenApiTypes.STR, enum=list(ORDERINGS)),
            OpenApiParameter("mine", OpenApiTypes.BOOL, description="Faqat men sanaganlar"),
        ],
        responses={200: StocktakeLineSerializer(many=True)},
    )
    def get(self, request, document_id):
        document = self.get_stocktake(document_id)
        lines = stocktake_lines(document)
        params = request.query_params
        search = (params.get("search") or "").strip()
        if search:
            lines = lines.filter(
                Q(product_variant__product__name__icontains=search)
                | Q(product_variant__name__icontains=search)
                | Q(product_variant__sku__iexact=search)
                | Q(product_variant__barcode=search)
            )
        if params.get("mine") in ("1", "true"):
            lines = lines.filter(counted_by=request.user)
        difference = params.get("difference") or "all"
        if difference not in DIFFERENCES:
            raise ValidationError({"difference": "Qiymat all, shortage, surplus, equal yoki changed bo‘lsin."})
        if difference != "all" and not _allowed(request, self, "inventory.view_stock"):
            raise PermissionDenied("Farq bo‘yicha saralash uchun qoldiqni ko‘rish ruxsati kerak.")
        if difference == "shortage":
            lines = lines.filter(quantity__lt=F("expected_quantity"))
        elif difference == "surplus":
            lines = lines.filter(quantity__gt=F("expected_quantity"))
        elif difference == "equal":
            lines = lines.filter(quantity=F("expected_quantity"))
        elif difference == "changed":
            # Lines whose stock moved after they were counted (a draft only).
            if document.status != WarehouseDocument.STATUS_DRAFT:
                lines = lines.none()
            else:
                current = Coalesce(
                    F("product_variant__stock__quantity"),
                    Value(Decimal("0")),
                    output_field=DecimalField(max_digits=14, decimal_places=3),
                )
                lines = lines.annotate(current_stock=current).exclude(expected_quantity=F("current_stock"))
        ordering = params.get("ordering") or "recent"
        if ordering not in ORDERINGS:
            raise ValidationError({"ordering": "Qiymat recent, position yoki name bo‘lsin."})
        lines = lines.order_by(*ORDERINGS[ordering])
        paginator = CountPagination()
        page = paginator.paginate_queryset(lines, request, view=self)
        context = line_context(request, self, document, page)
        return paginator.get_paginated_response(StocktakeLineSerializer(page, many=True, context=context).data)

    @extend_schema(request=StocktakeCountInputSerializer, responses={200: StocktakeLineSerializer})
    @keyed_inventory_mutation("stocktake_line", "stocktake.count")
    def post(self, request, document_id):
        document = self.get_stocktake(document_id)
        serializer = StocktakeCountInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        variants = ProductVariant.objects.filter(tenant=self.tenant).select_related("product")
        if data.get("barcode"):
            code = data["barcode"].strip()
            variant = variants.filter(barcode=code).first()
            if variant is None:
                from apps.catalog.services import card_service

                extra = card_service.variant_ids_for(self.tenant, [code])
                variant = variants.filter(pk__in=extra.values()).first() if extra else None
            if variant is None:
                return Response(
                    {"detail": "Bu shtrix-kod bo‘yicha tovar topilmadi.", "code": "barcode_not_found"},
                    status=status.HTTP_404_NOT_FOUND,
                )
        else:
            variant = variants.filter(pk=data["product_variant_id"]).first()
            if variant is None:
                return Response({"detail": "Tovar topilmadi."}, status=status.HTTP_404_NOT_FOUND)
        try:
            line = StocktakeService.count(
                document,
                user=request.user,
                variant=variant,
                quantity=data["quantity"],
                mode=data["mode"],
                note=data.get("note"),
            )
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_stocktake_line(line, request, self))


class StocktakeCountDetailView(_StocktakeView):
    """DELETE a counted product (scanned by mistake). A counter removes only their
    own lines; a user who may adjust stock removes any."""

    required_permission = COUNT

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, document_id, line_id):
        document = self.get_stocktake(document_id)
        try:
            StocktakeService.remove(
                document,
                line_id=line_id,
                user=request.user,
                any_line=_allowed(request, self, "inventory.adjust_stock"),
            )
        except WarehouseDocumentLine.DoesNotExist:
            return Response({"detail": "Qator topilmadi."}, status=status.HTTP_404_NOT_FOUND)
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


UNCOUNTED_ROW = inline_serializer(
    "StocktakeUncountedRow",
    fields={
        "product_variant": serializers.IntegerField(),
        "product_name": serializers.CharField(),
        "variant_name": serializers.CharField(),
        "sku": serializers.CharField(),
        "barcode": serializers.CharField(allow_null=True),
        "unit": serializers.CharField(),
        "category_name": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "stock_quantity": serializers.DecimalField(max_digits=14, decimal_places=3, required=False),
    },
)


class StocktakeUncountedView(_StocktakeView):
    """GET the covered goods the system holds that nobody has counted yet."""

    required_permission = COUNT_OR_VIEW

    @extend_schema(
        parameters=[OpenApiParameter("search", OpenApiTypes.STR)],
        responses={200: UNCOUNTED_ROW},
    )
    def get(self, request, document_id):
        document = self.get_stocktake(document_id)
        if document.status != WarehouseDocument.STATUS_DRAFT:
            raise ValidationError({"detail": "Sanalmaganlar ro‘yxati faqat qoralamada bo‘ladi."})
        rows = uncounted_stock(document)
        search = (request.query_params.get("search") or "").strip()
        if search:
            rows = rows.filter(
                Q(product_variant__product__name__icontains=search)
                | Q(product_variant__name__icontains=search)
                | Q(product_variant__sku__iexact=search)
                | Q(product_variant__barcode=search)
            )
        show_stock = _allowed(request, self, "inventory.view_stock")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        data = []
        for stock in page:
            variant = stock.product_variant
            row = {
                "product_variant": variant.pk,
                "product_name": variant.product.name,
                "variant_name": variant.name,
                "sku": variant.sku,
                "barcode": variant.barcode,
                "unit": variant.unit,
                "category_name": variant.product.category.name,
                "is_active": variant.is_active and variant.product.is_active,
            }
            if show_stock:
                row["stock_quantity"] = str(stock.quantity)
            data.append(row)
        return paginator.get_paginated_response(data)


class StocktakeZeroUncountedView(_StocktakeView):
    """POST: write zero for every covered product that nobody counted, after all
    shelves are done. Needs the right to adjust stock."""

    required_permission = "inventory.adjust_stock"

    @extend_schema(
        request=None, responses={200: inline_serializer("StocktakeZeroed", {"added": serializers.IntegerField()})}
    )
    def post(self, request, document_id):
        document = self.get_stocktake(document_id)
        try:
            added = StocktakeService.zero_uncounted(document, user=request.user)
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"added": added})


class StocktakeImportView(_StocktakeView):
    """POST an Excel or CSV file of counts (Shtrix-kod or SKU, and Sanalgan). Every
    row is checked first; a file with a bad row changes nothing."""

    required_permission = "inventory.adjust_stock"
    parser_classes = [MultiPartParser, FormParser]

    @extend_schema(
        request={"multipart/form-data": StocktakeImportSerializer},
        responses={
            200: inline_serializer(
                "StocktakeImported", {"added": serializers.IntegerField(), "updated": serializers.IntegerField()}
            )
        },
    )
    def post(self, request, document_id):
        document = self.get_stocktake(document_id)
        serializer = StocktakeImportSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        rows = read_import_file(serializer.validated_data["file"], max_rows=MAX_STOCKTAKE_LINES)
        try:
            counts = StocktakeService.read_counts(self.tenant, rows)
            result = StocktakeService.apply_counts(
                document, user=request.user, counts=counts, mode=serializer.validated_data["mode"]
            )
        except StocktakeImportError as exc:
            return Response({"detail": str(exc), "rows": exc.rows[:100]}, status=status.HTTP_400_BAD_REQUEST)
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(result)


class StocktakeTemplateView(_StocktakeView):
    """GET an Excel sheet of the covered products to count on paper or in Excel and
    import back. "Sanalgan" holds what is counted so far; the system's quantity is
    left out on purpose, so counting stays blind."""

    required_permission = COUNT_OR_VIEW

    @extend_schema(
        responses={(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): OpenApiTypes.BINARY}
    )
    def get(self, request, document_id):
        document = self.get_stocktake(document_id)
        held = Stock.objects.filter(tenant=self.tenant, quantity__gt=0).values("product_variant_id")
        variants = (
            scope_variants(document)
            .filter(Q(is_active=True, product__is_active=True) | Q(pk__in=held))
            .select_related("product__category")
            .order_by("product__category__name", "product__name", "name", "pk")
        )
        total = variants.count()
        if total > MAX_STOCKTAKE_LINES:
            raise ValidationError(
                {
                    "detail": f"Bu qismda {total} ta tovar bor; shablonda ko‘pi bilan "
                    f"{MAX_STOCKTAKE_LINES} ta bo‘ladi. Inventarizatsiyani kategoriya bo‘yicha qismlarga bo‘ling."
                }
            )
        counted = dict(document.lines.values_list("product_variant_id", "quantity"))
        headers = ["Mahsulot", "Variant", "Kategoriya", "SKU", "Shtrix-kod", "Birlik", "Sanalgan"]

        def rows():
            for variant in variants.iterator(chunk_size=1000):
                value = counted.get(variant.pk)
                yield [
                    variant.product.name,
                    variant.name,
                    variant.product.category.name,
                    variant.sku,
                    variant.barcode or "",
                    variant.unit,
                    value,
                ]

        return excel_response(
            headers,
            rows(),
            f"ilbi-{document.display_number}-sanash.xlsx",
            document.display_number,
            formats={"SKU": "@", "Shtrix-kod": "@", "Sanalgan": QUANTITY_FORMAT},
            widths={"Mahsulot": 44, "Variant": 26, "Kategoriya": 24, "Shtrix-kod": 22, "Sanalgan": 14},
        )


def stocktake_export(view, request, document):
    """The stocktake as an Excel act: every counted product with the system's and the
    counted quantity, the difference and its value; totals per currency."""
    from .document_views import render_document

    payload = render_document(document, request, view.tenant)
    cost_allowed = "stocktake_cost" in payload
    lines = list(stocktake_lines(document).order_by("product_variant__product__name", "product_variant__name", "pk"))
    context = line_context(request, view, document, lines)
    rendered = StocktakeLineSerializer(lines, many=True, context=context).data
    headers = ["Mahsulot", "Variant", "Kategoriya", "SKU", "Shtrix-kod", "Birlik"]
    headers += ["Kutilgan", "Sanalgan", "Farq", "Valyuta"]
    if cost_allowed:
        headers += ["Asl narx", "Farq (asl narxda)"]
    headers += ["Sotuv narxi", "Farq (sotuv narxi)", "Sanadi", "Izoh"]

    def money(value):
        return Decimal(value) if value is not None else None

    def rows():
        for line in rendered:
            row = [
                line["product_name"],
                line["variant_name"],
                line["category_name"],
                line["sku"],
                line["barcode"] or "",
                line["unit"],
                Decimal(line["expected_quantity"]),
                Decimal(line["quantity"]),
                Decimal(line["difference"]),
                line["currency"],
            ]
            if cost_allowed:
                row += [money(line.get("cost_price")), money(line.get("difference_cost"))]
            row += [Decimal(line["sale_price"]), Decimal(line["difference_sale"])]
            row += [line["counted_by_name"], line["note"]]
            yield row

    summary = payload["stocktake"]
    scope = payload.get("scope_category_name") and f"Kategoriya: {payload['scope_category_name']}"
    if not scope and document.scope_supplier_id:
        # The supplier's name only for those who may see suppliers.
        name = payload.get("scope_supplier_name")
        scope = f"Ta’minotchi: {name}" if name else "Bitta ta’minotchi tovarlari"
    details = [
        ("Hujjat", f"Inventarizatsiya {document.display_number}"),
        ("Holat", document.get_status_display()),
        ("Qism", scope or "Barcha tovarlar"),
        ("Sanalgan tovarlar", summary["counted_lines"]),
        ("Kamomad", f"{summary['shortage_lines']} ta tovar"),
        ("Ortiqcha", f"{summary['surplus_lines']} ta tovar"),
        ("Mos kelgan", f"{summary['equal_lines']} ta tovar"),
    ]
    if document.note:
        details.append(("Izoh", document.note))
    details.append(("Tuzdi", payload["created_by_name"]))
    if document.completed_at:
        details.append(("Yakunladi", payload["completed_by_name"]))
    currency_column = headers.index("Valyuta")
    amount_columns = {headers.index("Farq (sotuv narxi)"): "Farq (sotuv narxi)"}
    if cost_allowed:
        amount_columns[headers.index("Farq (asl narxda)")] = "Farq (asl narxda)"
    notes = [
        ("Kutilgan", "Tovar sanalgan paytdagi tizim qoldig‘i."),
        ("Farq", "Sanalgan − kutilgan: manfiy son kamomad, musbat son ortiqcha."),
    ]
    if cost_allowed:
        notes.append(
            (
                "Farq (asl narxda)",
                "Yakunlangan hujjatda kamomad olingan partiyalar tannarxida, ortiqcha oxirgi kirim narxida; "
                "qoralamada oxirgi kirim narxi bo‘yicha taxmin.",
            )
        )
    return excel_response(
        headers,
        rows(),
        f"ilbi-{document.display_number}.xlsx",
        document.display_number,
        formats={
            "Kutilgan": QUANTITY_FORMAT,
            "Sanalgan": QUANTITY_FORMAT,
            "Farq": QUANTITY_FORMAT,
            "Asl narx": MONEY_FORMAT,
            "Farq (asl narxda)": MONEY_FORMAT,
            "Sotuv narxi": MONEY_FORMAT,
            "Farq (sotuv narxi)": MONEY_FORMAT,
            "SKU": "@",
            "Shtrix-kod": "@",
        },
        widths={"Mahsulot": 44, "Variant": 24, "Kategoriya": 22, "Shtrix-kod": 22, "Izoh": 30},
        heading=True,
        report={
            "tenant": view.tenant.name,
            "heading": f"Inventarizatsiya dalolatnomasi {document.display_number}",
            "scope": f"Inventarizatsiya {document.display_number}",
            "details": details,
            "heading_details": [(label, value) for label, value in details if label in {"Holat", "Qism"}],
            "groups": [
                {
                    "title": "Farq summasi · valyutalar bo‘yicha",
                    "key": currency_column,
                    "columns": amount_columns,
                    "footer_label": "Farq summasi",
                },
            ],
            "footer": [0],
            "notes": notes,
        },
    )


def complete_stocktake(view, request, document):
    """Complete now (200) or, with more corrections than one request may write,
    hand it to a background worker (202); the document then reports
    ``completion_pending`` until it is completed or ``completion_error`` says why not."""
    from apps.inventory.tasks import complete_stocktake_task

    from .document_views import render_document

    try:
        if StocktakeService.differences(document) <= SYNC_COMPLETE_LIMIT:
            document = StocktakeService.complete(document, user=request.user)
            return Response(render_document(document, request, view.tenant))
        with transaction.atomic():
            document = StocktakeService.queue_completion(document, user=request.user)
            try:
                complete_stocktake_task.delay(document.pk, request.user.pk)
            except Exception:
                # The queue is down: nothing was marked, the user may try again.
                transaction.set_rollback(True)
                return Response(
                    {"detail": "Fon xizmati hozir ishlamayapti. Birozdan keyin qayta urinib ko‘ring."},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )
    except WarehouseDocumentError as exc:
        return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    return Response(render_document(document, request, view.tenant), status=status.HTTP_202_ACCEPTED)
