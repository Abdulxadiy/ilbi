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
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.query_params import positive_id
from api.v1.inventory.document_serializers import (
    WarehouseDocumentCancelSerializer,
    WarehouseDocumentDetailSerializer,
    WarehouseDocumentListSerializer,
    WarehouseDocumentWriteSerializer,
    _user_name,
)
from api.v1.inventory.idempotency import keyed_inventory_mutation
from apps.accounts.services.permission_service import PermissionService
from apps.catalog.services.bundle_service import BundleConflict
from apps.catalog.services.price_service import LINE_PRICE_FIELDS
from apps.core.spreadsheets import (
    INTEGER_FORMAT,
    MAX_EXPORT_ROWS,
    MONEY_FORMAT,
    QUANTITY_FORMAT,
    XLSX_MIME,
    excel_response,
)
from apps.inventory.models import Stock, SupplierLedgerEntry, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services import WarehouseDocumentError, WarehouseDocumentService
from apps.inventory.services.document_service import PAYMENT_FIELDS
from apps.inventory.services.supplier_ledger_service import document_payments

from ._base import InventoryAPIView

ANY_DOCUMENT_WRITE = ["inventory.add_stock_intake", "inventory.adjust_stock"]
PRICE_PERMISSION = "catalog.change_product"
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

    def require_payment_access(self, terms, method):
        """An intake paid as it is taken moves money, so it needs the rights of a supplier
        payment; from the till it needs the cashbox right too, like the payment form."""
        if terms not in WarehouseDocument.PAID_NOW_TERMS:
            return
        codes = ("inventory.pay_supplier", "inventory.view_supplier", "catalog.view_cost_price")
        if not all(_allowed(self.request, self, code) for code in codes):
            raise PermissionDenied(
                "Naqdga yoki qisman to‘lab olingan qabul uchun «Ta’minotchiga to‘lov» ruxsati kerak. "
                "«Nasiyaga» deb belgilang yoki do‘kon egasidan so‘rang."
            )
        if method == SupplierLedgerEntry.METHOD_CASH and not _allowed(self.request, self, "cashbox.record_expense"):
            raise PermissionDenied("Kassadan naqd to‘lash uchun kassaga xarajat yozish ruxsati kerak. Boshqa usulni tanlang.")

    def require_price_access(self, data):
        """New sale prices on intake lines need "Mahsulotni tahrirlash". Without it, lines sent
        without prices keep the ones already entered, and a price sent anyway is refused."""
        lines = data.get("lines")
        if not lines or _allowed(self.request, self, PRICE_PERMISSION):
            return
        if any(line.get(field) is not None for line in lines for field in LINE_PRICE_FIELDS):
            raise PermissionDenied("Yangi sotuv narxini yozish uchun “Mahsulotni tahrirlash” ruxsati kerak.")
        for line in lines:
            for field in LINE_PRICE_FIELDS:
                line.pop(field, None)

    def get_document(self, document_id):
        return get_object_or_404(WarehouseDocument, pk=document_id, tenant=self.tenant)

    def filtered(self, request):
        """The documents of the list's filters (kind, status, supplier, days, payment, search), newest first."""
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
        if date_from and date_to and date_from > date_to:
            raise ValidationError({"date_to": "Tugash sanasi boshlanish sanasidan oldin bo‘lmasin."})
        if date_from:
            documents = documents.filter(created_at__date__gte=date_from)
        if date_to:
            documents = documents.filter(created_at__date__lte=date_to)
        payment = params.get("payment")
        if payment and payment != "all":
            documents = self._filter_payment(documents, payment)
        terms = params.get("terms")
        if terms and terms != "all":
            documents = self._filter_terms(documents, terms)
        search = (params.get("search") or "").strip()
        if search:
            match = Q(invoice_number__icontains=search) | Q(note__icontains=search)
            digits = "".join(ch for ch in search if ch.isdecimal())
            if digits and len(digits) <= 9:
                match |= Q(number=int(digits))
            if _allowed(request, self, "inventory.view_supplier"):
                match |= Q(supplier__name__icontains=search) | Q(supplier_name__icontains=search)
            documents = documents.filter(match)
        return documents.order_by("-created_at", "-pk")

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


    def _filter_terms(self, documents, wanted):
        """``credit`` (taken on credit, part paid included) or ``paid`` (paid as it was taken)."""
        if wanted not in (WarehouseDocument.TERMS_CREDIT, WarehouseDocument.TERMS_PAID):
            raise ValidationError({"terms": "Qiymat credit yoki paid bo‘lsin."})
        if not _allowed(self.request, self, "inventory.view_supplier"):
            raise PermissionDenied("Nasiya yoki naqd bo‘yicha saralash uchun ta’minotchilarni ko‘rish ruxsati kerak.")
        intakes = documents.filter(kind=WarehouseDocument.KIND_INTAKE, supplier__isnull=False)
        if wanted == WarehouseDocument.TERMS_PAID:
            return intakes.filter(payment_terms=wanted)
        # Intakes saved before the choice existed have no terms; they went onto the balance.
        return intakes.exclude(payment_terms=WarehouseDocument.TERMS_PAID)


def _parse_date(value, name):
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError({name: "Sana YYYY-MM-DD ko‘rinishida bo‘lsin."}) from None


def line_cost():
    """A line's cost rounded to cents first, exactly like the document and the supplier's balance.
    A stocktake line counts its difference: surplus minus shortage."""
    moved = Case(
        When(expected_quantity__isnull=False, then=F("quantity") - F("expected_quantity")),
        default=F("quantity"),
        output_field=DecimalField(max_digits=15, decimal_places=3),
    )
    return Round(
        ExpressionWrapper(moved * F("cost_price"), output_field=DecimalField(max_digits=28, decimal_places=5)),
        2,
    )


def document_cost_totals_by_id(ids):
    """{document id: {currency: cost}} of the given documents."""
    totals = {}
    rows = (
        WarehouseDocumentLine.objects.filter(document_id__in=ids, cost_price__isnull=False)
        .values("document_id", "product_variant__product__category__currency")
        .annotate(total=Sum(line_cost()))
    )
    for row in rows:
        currency = row["product_variant__product__category__currency"]
        totals.setdefault(row["document_id"], {})[currency] = Decimal(row["total"]).quantize(Decimal("0.01"))
    return totals


class WarehouseDocumentListCreateView(_DocumentView):
    """GET a page of documents; POST a new draft. A draft changes no stock."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_stock", "POST": ANY_DOCUMENT_WRITE}

    @extend_schema(responses={200: WarehouseDocumentListSerializer(many=True)})
    def get(self, request):
        documents = self.filtered(request)
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(documents, request)
        context = {
            "request": request,
            "document_cost_totals": document_cost_totals_by_id([document.pk for document in page]),
            "document_payments": document_payments(self.tenant, page),
        }
        data = WarehouseDocumentListSerializer(page, many=True, context=context).data
        return paginator.get_paginated_response(data)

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
        self.require_price_access(data)
        self.require_payment_access(data.get("payment_terms"), data.get("payment_method"))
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
                payment={name: data.get(name) for name in PAYMENT_FIELDS},
            )
        except WarehouseDocumentError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(render_document(document, request, self.tenant), status=status.HTTP_201_CREATED)


PAYMENT_LABELS = {"paid": "To‘langan", "partial": "Qisman to‘langan", "unpaid": "To‘lanmagan"}
PAYMENT_FILTER_LABELS = {"open": "To‘lanmagan va qisman", "overdue": "Muddati o‘tgan", "paid": "To‘langan"}
DOCUMENT_HEADERS = [
    "Raqam", "Turi", "Holat", "Ta’minotchi", "Faktura", "Faktura sanasi", "Qatorlar", "Valyuta", "Summa",
    "Olingan", "To‘langan", "Qoldiq", "To‘lov holati", "To‘lov muddati", "Tuzdi", "Yaratilgan", "Yakunlangan", "Izoh",
]


class WarehouseDocumentListExportView(_DocumentView):
    """The documents list as an Excel file, with the list's filters (owner only)."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "inventory.view_stock"
    http_method_names = ["get", "head", "options"]

    @extend_schema(responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        documents = self.filtered(request)
        count = documents.count()
        if count > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")
        today = timezone.localdate()

        def payment_label(document, payment):
            if not payment:
                return ""
            if payment["status"] != "paid" and document.payment_due_on and document.payment_due_on < today:
                return "Muddati o‘tgan"
            return PAYMENT_LABELS.get(payment["status"], "")

        def rows():
            ids = list(documents.values_list("pk", flat=True))
            for start in range(0, len(ids), 500):
                chunk = list(document_queryset(self.tenant).annotate(lines_count=Count("lines"))
                             .filter(pk__in=ids[start:start + 500]).order_by("-created_at", "-pk"))
                totals = document_cost_totals_by_id([document.pk for document in chunk])
                payments = document_payments(self.tenant, chunk)
                for document in chunk:
                    payment = payments.get(document.pk)
                    supplier = document.supplier_name if document.status == WarehouseDocument.STATUS_COMPLETED else (
                        document.supplier.name if document.supplier_id else "")
                    sums = totals.get(document.pk, {})
                    for currency in sorted(sums) or [""]:
                        paid = payment["paid"].get(currency) if payment else None
                        owed = payment["amounts"].get(currency) if payment else None
                        yield [
                            document.display_number,
                            document.get_kind_display(),
                            document.get_status_display(),
                            supplier,
                            document.invoice_number,
                            document.invoice_date,
                            document.lines_count,
                            currency,
                            sums.get(currency),
                            document.get_payment_terms_display() or ("Nasiyaga" if payment else ""),
                            paid,
                            owed - paid if owed is not None and paid is not None else None,
                            payment_label(document, payment),
                            document.payment_due_on,
                            _user_name(document.created_by, document, "created_at"),
                            document.created_at,
                            document.completed_at,
                            document.note,
                        ]

        params = request.query_params
        details = []
        if params.get("search"):
            details.append(("Qidiruv", params["search"]))
        if params.get("kind") in dict(WarehouseDocument.KIND_CHOICES):
            details.append(("Hujjat turi", dict(WarehouseDocument.KIND_CHOICES)[params["kind"]]))
        if params.get("status") in dict(WarehouseDocument.STATUS_CHOICES):
            details.append(("Holat", dict(WarehouseDocument.STATUS_CHOICES)[params["status"]]))
        if params.get("payment") in PAYMENT_FILTER_LABELS:
            details.append(("To‘lov holati", PAYMENT_FILTER_LABELS[params["payment"]]))
        if params.get("terms") in dict(WarehouseDocument.TERMS_CHOICES):
            details.append(("Olingan", dict(WarehouseDocument.TERMS_CHOICES)[params["terms"]]))
        if params.get("supplier_id"):
            from apps.inventory.models import Supplier

            name = Supplier.objects.filter(tenant=self.tenant, pk=params["supplier_id"]).values_list("name", flat=True).first()
            details.append(("Ta’minotchi", name or "Topilmadi"))
        from api.v1.exports import period_text

        period = period_text(params.get("date_from"), params.get("date_to"))
        if period:
            details.append(("Davr", period))
        kinds = dict(WarehouseDocument.KIND_CHOICES)
        by_kind = (
            WarehouseDocumentLine.objects.filter(document__in=documents.order_by().values("pk"), cost_price__isnull=False)
            .values("document__kind", "product_variant__product__category__currency")
            .annotate(total=Sum(line_cost()))
            .order_by("document__kind", "product_variant__product__category__currency")
        )
        counted = (
            WarehouseDocument.objects.filter(pk__in=documents.order_by().values("pk"))
            .values("kind").annotate(rows=Count("pk")).order_by("kind")
        )
        summed = {header: DOCUMENT_HEADERS.index(header) for header in ("To‘langan", "Qoldiq")}
        if params.get("kind") in kinds:  # One kind: its sums add up to something real.
            summed["Summa"] = DOCUMENT_HEADERS.index("Summa")
        money = ["Summa", "To‘langan", "Qoldiq"]
        return excel_response(
            DOCUMENT_HEADERS,
            rows(),
            "ilbi-ombor-hujjatlari.xlsx",
            "Ombor hujjatlari",
            formats={"Raqam": "@", "Faktura": "@", "Qatorlar": INTEGER_FORMAT, **dict.fromkeys(money, MONEY_FORMAT)},
            widths={"Raqam": 14, "Turi": 22, "Holat": 16, "Ta’minotchi": 28, "Faktura": 18, "Qatorlar": 12,
                    "Valyuta": 11, "Olingan": 16, "To‘lov holati": 18, "Tuzdi": 22, "Yaratilgan": 20, "Yakunlangan": 20, "Izoh": 36},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Ombor hujjatlari",
                "scope": "Joriy filtrlarga mos barcha hujjatlar",
                "heading_details": details,
                "details": [*details, ("Hujjatlar soni", count)],
                "groups": [{
                    "title": "Hujjatlar · valyutalar bo‘yicha",
                    "key": DOCUMENT_HEADERS.index("Valyuta"),
                    "columns": {index: header for header, index in summed.items()},
                }],
                "footer": [0],
                "sections": [
                    {
                        "title": "Turlar bo‘yicha summa",
                        "lines": [
                            (f"{kinds.get(row['document__kind'], row['document__kind'])} · "
                             f"{row['product_variant__product__category__currency']}", row["total"])
                            for row in by_kind
                        ],
                    },
                    {
                        "title": "Turlar bo‘yicha soni",
                        "value_header": "Soni",
                        "format": INTEGER_FORMAT,
                        "lines": [(kinds.get(row["kind"], row["kind"]), row["rows"]) for row in counted],
                    },
                ],
                "notes": [
                    ("Qator", "Har hujjat uchun valyutasi bo‘yicha bitta qator (ikki valyutali hujjat ikki qator)."),
                    ("Summa", "Kirim narxi bo‘yicha; inventarizatsiyada ortiqcha minus kamomad."),
                    ("Olingan", "Tovar ta’minotchidan nasiyaga, naqdga yoki qisman to‘lab olingani."),
                    ("To‘langan, qoldiq", "Faqat ta’minotchili yakunlangan kirim uchun: shu hujjatga tushgan to‘lov va qolgan qarz."),
                    ("Jami", "Summa jamisi faqat bitta hujjat turi tanlanganda chiqadi: turli turlarni qo‘shib bo‘lmaydi."),
                    ("Sana", "Hujjat yaratilgan kun; vaqtlar Toshkent vaqti bo‘yicha."),
                ],
            },
        )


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
        self.require_price_access(data)
        self.require_payment_access(data.get("payment_terms"), data.get("payment_method"))
        fields = {
            name: data[name]
            for name in (
                "supplier",
                "invoice_number",
                "invoice_date",
                "payment_due_on",
                *PAYMENT_FIELDS,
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
        self.require_payment_access(document.payment_terms, document.payment_method)
        try:
            document = WarehouseDocumentService.complete(document, user=request.user)
        except BundleConflict as exc:
            # The recipe changed after the draft was written (F-12): nothing moved. The
            # client reloads the document and shows what the new recipe would move.
            return Response(
                {
                    "detail": str(exc),
                    "code": "bundle_recipe_changed",
                    "revision": exc.revision,
                    "document": render_document(document, request, self.tenant),
                },
                status=status.HTTP_409_CONFLICT,
            )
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
        bundle = payload.get("bundle") or {}
        bundle_parts = bundle.get("components") or []
        part_costs = {row["variant"]: row.get("cost") for row in (payload.get("bundle_cost") or [])}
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
            # A bundle document has one line (the bundle); what moved with it is listed under
            # it, so the file says what the shop actually assembled or took apart (F-12).
            for part in bundle_parts:
                row = [f"↳ {part['name']}", "", "", "", "", "", part.get("unit", ""),
                       Decimal(part["quantity"]), ""]
                if cost_allowed:
                    cost = part_costs.get(part["variant"])
                    row += [None, Decimal(cost) if cost is not None else None]
                row += [None, None]
                row += ["", ""] if not out else [""]
                if document.kind == WarehouseDocument.KIND_WRITE_OFF:
                    row.append("")
                row.append("")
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
        if supplier_allowed and document.payment_terms:
            details.append(("Olingan", document.get_payment_terms_display()))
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
                "notes": [("Sotuv summasi", "Miqdor × sotuv narxi (hozirgi).")],
            },
        )
