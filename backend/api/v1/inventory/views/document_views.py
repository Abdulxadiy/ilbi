from datetime import date
from decimal import Decimal

from django.db.models import Case, Count, DecimalField, ExpressionWrapper, F, Prefetch, Q, Sum, When
from django.db.models.functions import Round
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission
from api.query_params import positive_id
from api.v1.inventory.document_serializers import (
    WarehouseDocumentCancelSerializer,
    WarehouseDocumentDetailSerializer,
    WarehouseDocumentListSerializer,
    WarehouseDocumentWriteSerializer,
)
from api.v1.inventory.idempotency import keyed_inventory_mutation
from apps.accounts.services.permission_service import PermissionService
from apps.core.spreadsheets import MONEY_FORMAT, QUANTITY_FORMAT, excel_response
from apps.inventory.models import Stock, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services import WarehouseDocumentError, WarehouseDocumentService
from apps.inventory.services.supplier_ledger_service import document_payments

from ._base import InventoryAPIView

ANY_DOCUMENT_WRITE = ["inventory.add_stock_intake", "inventory.adjust_stock"]
LINE_QUERYSET = WarehouseDocumentLine.objects.select_related("product_variant__product__category", "batch")


def _allowed(request, view, code):
    return PermissionService.has_permission(request.user, code, tenant=view.tenant, employee=view.employee)


def document_queryset(tenant):
    return WarehouseDocument.objects.filter(tenant=tenant).select_related(
        "supplier", "created_by", "completed_by", "cancelled_by", "scope_category", "scope_supplier"
    )


def render_document(document, request, tenant):
    """The detail payload, with current stock figures for the lines of a draft. A
    stocktake carries its summary instead of its lines (see the counts endpoint)."""
    if document.kind == WarehouseDocument.KIND_STOCKTAKE:
        document = document_queryset(tenant).get(pk=document.pk)
        return WarehouseDocumentDetailSerializer(document, context={"request": request}).data
    document = document_queryset(tenant).prefetch_related(Prefetch("lines", queryset=LINE_QUERYSET)).get(pk=document.pk)
    context = {"request": request, "document_payments": document_payments(tenant, [document])}
    if document.status == WarehouseDocument.STATUS_DRAFT:
        variant_ids = {line.product_variant_id for line in document.lines.all()}
        stock = Stock.objects.filter(tenant=tenant, product_variant_id__in=variant_ids).values_list(
            "product_variant_id", "quantity", "last_cost_price"
        )
        context["stock_quantities"] = {variant: quantity for variant, quantity, _ in stock}
        context["stock_costs"] = {variant: cost for variant, _, cost in stock}
    return WarehouseDocumentDetailSerializer(document, context=context).data


class _DocumentView(InventoryAPIView):
    def require_kind(self, kind):
        code = WarehouseDocumentService.required_permission(kind)
        if not _allowed(self.request, self, code):
            raise PermissionDenied("Bu turdagi hujjat uchun ruxsatingiz yo‘q.")

    def require_supplier_access(self, data):
        chosen = data.get("supplier") is not None or data.get("scope_supplier") is not None
        if chosen and not _allowed(self.request, self, "inventory.view_supplier"):
            raise PermissionDenied("Ta’minotchini tanlash uchun ta’minotchilarni ko‘rish ruxsati kerak.")

    def get_document(self, document_id):
        return get_object_or_404(WarehouseDocument, pk=document_id, tenant=self.tenant)


def _parse_date(value, name):
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError({name: "Sana YYYY-MM-DD ko‘rinishida bo‘lsin."}) from None


class WarehouseDocumentListCreateView(_DocumentView):
    """GET a page of documents; POST a new draft. A draft changes no stock."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_stock", "POST": ANY_DOCUMENT_WRITE}

    @extend_schema(responses={200: WarehouseDocumentListSerializer(many=True)})
    def get(self, request):
        documents = document_queryset(self.tenant).annotate(lines_count=Count("lines"))
        params = request.query_params
        kind = params.get("kind")
        if kind and kind != "all":
            if kind not in dict(WarehouseDocument.KIND_CHOICES):
                raise ValidationError({"kind": "Hujjat turi noto‘g‘ri."})
            documents = documents.filter(kind=kind)
        state = params.get("status")
        if state and state != "all":
            if state not in dict(WarehouseDocument.STATUS_CHOICES):
                raise ValidationError({"status": "Holat noto‘g‘ri."})
            documents = documents.filter(status=state)
        supplier_id = positive_id(params.get("supplier_id"), "supplier_id")
        if supplier_id:
            documents = documents.filter(supplier_id=supplier_id)
        date_from = _parse_date(params.get("date_from"), "date_from")
        date_to = _parse_date(params.get("date_to"), "date_to")
        if date_from:
            documents = documents.filter(created_at__date__gte=date_from)
        if date_to:
            documents = documents.filter(created_at__date__lte=date_to)
        payment = params.get("payment")
        if payment and payment != "all":
            documents = self._filter_payment(documents, payment)
        search = (params.get("search") or "").strip()
        if search:
            match = Q(invoice_number__icontains=search) | Q(note__icontains=search)
            digits = "".join(ch for ch in search if ch.isdigit())
            if digits and len(digits) <= 9:
                match |= Q(number=int(digits))
            if _allowed(request, self, "inventory.view_supplier"):
                match |= Q(supplier__name__icontains=search) | Q(supplier_name__icontains=search)
            documents = documents.filter(match)
        documents = documents.order_by("-created_at", "-pk")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(documents, request)
        ids = [document.pk for document in page]
        # Each line is rounded to cents first, exactly like the document and the supplier's balance.
        # A stocktake's sum is its net difference: surplus minus shortage.
        moved = Case(
            When(expected_quantity__isnull=False, then=F("quantity") - F("expected_quantity")),
            default=F("quantity"),
            output_field=DecimalField(max_digits=15, decimal_places=3),
        )
        cost = Round(
            ExpressionWrapper(moved * F("cost_price"), output_field=DecimalField(max_digits=28, decimal_places=5)),
            2,
        )
        totals = {}
        rows = (
            WarehouseDocumentLine.objects.filter(document_id__in=ids, cost_price__isnull=False)
            .values("document_id", "product_variant__product__category__currency")
            .annotate(total=Sum(cost))
        )
        for row in rows:
            currency = row["product_variant__product__category__currency"]
            totals.setdefault(row["document_id"], {})[currency] = Decimal(row["total"]).quantize(Decimal("0.01"))
        context = {
            "request": request,
            "document_cost_totals": totals,
            "document_payments": document_payments(self.tenant, page),
        }
        data = WarehouseDocumentListSerializer(page, many=True, context=context).data
        return paginator.get_paginated_response(data)

    def _filter_payment(self, documents, wanted):
        """``open`` (unpaid or part paid), ``overdue`` (open and past its due date) or ``paid``."""
        if wanted not in ("open", "overdue", "paid"):
            raise ValidationError({"payment": "Qiymat open, overdue yoki paid bo‘lsin."})
        if not _allowed(self.request, self, "inventory.view_supplier"):
            raise PermissionDenied("To‘lov holati bo‘yicha saralash uchun ta’minotchilarni ko‘rish ruxsati kerak.")
        intakes = documents.filter(
            kind=WarehouseDocument.KIND_INTAKE, status=WarehouseDocument.STATUS_COMPLETED, supplier__isnull=False
        )
        if wanted == "overdue":
            intakes = intakes.filter(payment_due_on__lt=timezone.localdate())
        known = document_payments(
            self.tenant, intakes.select_related(None).only("pk", "kind", "status", "supplier_id")
        )
        ids = [pk for pk, info in known.items() if (info["status"] == "paid") == (wanted == "paid")]
        return documents.filter(pk__in=ids)

    @extend_schema(request=WarehouseDocumentWriteSerializer, responses={201: WarehouseDocumentDetailSerializer})
    @keyed_inventory_mutation("document", "document.create")
    def post(self, request):
        serializer = WarehouseDocumentWriteSerializer(
            data=request.data, context={"tenant": self.tenant, "request": request}
        )
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        kind = data.get("kind")
        if not kind:
            raise ValidationError({"kind": "Hujjat turini tanlang."})
        self.require_kind(kind)
        self.require_supplier_access(data)
        try:
            document = WarehouseDocumentService.create_draft(
                tenant=self.tenant,
                kind=kind,
                created_by=request.user,
                supplier=data.get("supplier"),
                invoice_number=data.get("invoice_number", ""),
                invoice_date=data.get("invoice_date"),
                payment_due_on=data.get("payment_due_on"),
                note=data.get("note", ""),
                lines=data.get("lines", []),
                scope_category=data.get("scope_category"),
                scope_supplier=data.get("scope_supplier"),
            )
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_document(document, request, self.tenant), status=status.HTTP_201_CREATED)


class WarehouseDocumentDetailView(_DocumentView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_stock", "PATCH": ANY_DOCUMENT_WRITE}

    @extend_schema(responses={200: WarehouseDocumentDetailSerializer})
    def get(self, request, document_id):
        return Response(render_document(self.get_document(document_id), request, self.tenant))

    @extend_schema(request=WarehouseDocumentWriteSerializer, responses={200: WarehouseDocumentDetailSerializer})
    def patch(self, request, document_id):
        document = self.get_document(document_id)
        self.require_kind(document.kind)
        serializer = WarehouseDocumentWriteSerializer(
            data=request.data, context={"tenant": self.tenant, "request": request}
        )
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if data.get("kind") and data["kind"] != document.kind:
            raise ValidationError({"kind": "Hujjat turini o‘zgartirib bo‘lmaydi."})
        self.require_supplier_access(data)
        fields = {
            name: data[name]
            for name in (
                "supplier",
                "invoice_number",
                "invoice_date",
                "payment_due_on",
                "note",
                "scope_category",
                "scope_supplier",
            )
            if name in data
        }
        try:
            document = WarehouseDocumentService.update_draft(document, fields=fields, lines=data.get("lines"))
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_document(document, request, self.tenant))


class WarehouseDocumentCompleteView(_DocumentView):
    """Write every line's stock movement in one transaction; all or nothing."""

    permission_classes = [HasEmployeePermission]
    required_permission = ANY_DOCUMENT_WRITE

    @extend_schema(
        request=None,
        responses={200: WarehouseDocumentDetailSerializer, 202: WarehouseDocumentDetailSerializer},
        description=(
            "A stocktake with many differences is completed by a background worker: 202, then poll the document."
        ),
    )
    @keyed_inventory_mutation("document", "document.complete")
    def post(self, request, document_id):
        document = self.get_document(document_id)
        self.require_kind(document.kind)
        if document.kind == WarehouseDocument.KIND_STOCKTAKE:
            from .stocktake_views import complete_stocktake

            return complete_stocktake(self, request, document)
        if document.supplier_id and not _allowed(request, self, "inventory.view_supplier"):
            raise PermissionDenied("Ta’minotchili hujjatni yakunlash uchun ta’minotchilarni ko‘rish ruxsati kerak.")
        try:
            document = WarehouseDocumentService.complete(document, user=request.user)
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_document(document, request, self.tenant))


class WarehouseDocumentCancelView(_DocumentView):
    permission_classes = [HasEmployeePermission]
    required_permission = ANY_DOCUMENT_WRITE

    @extend_schema(request=WarehouseDocumentCancelSerializer, responses={200: WarehouseDocumentDetailSerializer})
    @keyed_inventory_mutation("document", "document.cancel")
    def post(self, request, document_id):
        document = self.get_document(document_id)
        self.require_kind(document.kind)
        serializer = WarehouseDocumentCancelSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            document = WarehouseDocumentService.cancel(
                document, user=request.user, reason=serializer.validated_data.get("reason", "")
            )
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_document(document, request, self.tenant))


class WarehouseDocumentExportView(_DocumentView):
    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.view_stock"

    @extend_schema(
        responses={(200, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"): OpenApiTypes.BINARY}
    )
    def get(self, request, document_id):
        document = self.get_document(document_id)
        if document.kind == WarehouseDocument.KIND_STOCKTAKE:
            from .stocktake_views import stocktake_export

            return stocktake_export(self, request, document)
        payload = render_document(document, request, self.tenant)
        cost_allowed = "cost_totals" in payload
        supplier_allowed = "supplier_name" in payload
        out = document.kind != WarehouseDocument.KIND_INTAKE
        headers = ["Mahsulot", "№", "Variant", "SKU", "Shtrix-kod", "MXIK", "Birlik", "Miqdor", "Valyuta"]
        if cost_allowed:
            headers += ["Kirim narxi", "Kirim summasi"]
        headers += ["Sotuv narxi", "Sotuv summasi"]
        headers += ["Partiya", "Yaroqlilik"] if not out else ["Partiya"]
        if document.kind == WarehouseDocument.KIND_WRITE_OFF:
            headers.append("Sabab")
        headers.append("Izoh")

        def rows():
            for line in payload["lines"]:
                row = [
                    line["product_name"],
                    line["position"],
                    line["variant_name"],
                    line["sku"],
                    line["barcode"] or "",
                    line["mxik"] or "",
                    line["unit"],
                    Decimal(line["quantity"]),
                    line["currency"],
                ]
                if cost_allowed:
                    row += [
                        Decimal(line["cost_price"]) if line.get("cost_price") is not None else None,
                        Decimal(line["cost_total"]) if line.get("cost_total") is not None else None,
                    ]
                sale_price = Decimal(line["sale_price"])
                row += [sale_price, (sale_price * Decimal(line["quantity"])).quantize(Decimal("0.01"))]
                row += [line["batch_code"], line["expires_on"] or ""] if not out else [line["batch_label"]]
                if document.kind == WarehouseDocument.KIND_WRITE_OFF:
                    row.append(line["reason_label"])
                row.append(line["note"])
                yield row

        currency_column = headers.index("Valyuta")
        amount_columns = {headers.index("Sotuv summasi"): "Sotuv summasi"}
        if cost_allowed:
            amount_columns[headers.index("Kirim summasi")] = "Kirim summasi"
        details = [
            ("Hujjat", f"{document.get_kind_display()} {document.display_number}"),
            ("Holat", document.get_status_display()),
        ]
        if supplier_allowed and payload.get("supplier_name"):
            details.append(("Ta’minotchi", payload["supplier_name"]))
        if document.invoice_number:
            details.append(("Faktura raqami", document.invoice_number))
        if document.invoice_date:
            details.append(("Faktura sanasi", f"{document.invoice_date:%d.%m.%Y}"))
        if document.note:
            details.append(("Izoh", document.note))
        details.append(("Tuzdi", payload["created_by_name"]))
        if document.completed_at:
            details.append(("Yakunladi", payload["completed_by_name"]))
        formats = {
            "Miqdor": QUANTITY_FORMAT,
            "Kirim narxi": MONEY_FORMAT,
            "Kirim summasi": MONEY_FORMAT,
            "Sotuv narxi": MONEY_FORMAT,
            "Sotuv summasi": MONEY_FORMAT,
            "SKU": "@",
            "Shtrix-kod": "@",
            "MXIK": "@",
        }
        return excel_response(
            headers,
            rows(),
            f"ilbi-{document.display_number}.xlsx",
            document.display_number,
            formats=formats,
            widths={"Mahsulot": 48, "№": 6, "Variant": 28, "Shtrix-kod": 22, "Izoh": 32},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": f"{document.get_kind_display()} hujjati {document.display_number}",
                "scope": f"{document.get_kind_display()} {document.display_number}",
                "details": details,
                # The title line keeps to what identifies the paper; notes and names stay on the summary.
                "heading_details": [
                    (label, value)
                    for label, value in details
                    if label in {"Holat", "Ta’minotchi", "Faktura raqami", "Faktura sanasi"}
                ],
                "groups": [
                    {
                        "title": "Hujjat summasi · valyutalar bo‘yicha",
                        "key": currency_column,
                        "columns": amount_columns,
                    },
                ],
                "footer": [0],
                "notes": [("Sotuv summasi", "Miqdor × tavsiya etilgan sotuv narxi (hozirgi).")],
            },
        )
