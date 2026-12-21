"""Sale prices (F-13): the revaluation table, saving it, and the history of every price change.

The table and saving need "Mahsulotni tahrirlash" (``catalog.change_product``); the history needs
"Mahsulotlarni ko‘rish" and its Excel file is for the owner, like the other data lists. What the
shop paid (the "asl narx": last cost and the markup over it) is shown only with
``catalog.view_cost_price``, and Ulgurji 2 (``price_min``) only with ``catalog.view_wholesale2``:
without it the table and history leave it out, and a history row that changed only Ulgurji 2 is
not listed.
History rows live on the server only, so the desktop forwards these routes live
(``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``).
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db.models import OuterRef, Q, Subquery
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.query_params import day_range, positive_id
from apps.accounts.services.deputy_service import acting_name
from apps.accounts.services.permission_service import PermissionService
from apps.catalog import wholesale
from apps.catalog.models import PriceChange, ProductVariant
from apps.catalog.services import PriceConflict, PriceService, PriceServiceError
from apps.catalog.services.price_service import MAX_REVALUE_LINES
from apps.core.spreadsheets import MONEY_FORMAT, PERCENT_FORMAT, XLSX_MIME, excel_response

from ._base import CatalogAPIView

COST_PERMISSION = "catalog.view_cost_price"
MAX_EXPORT_ROWS = 20000
TRUE = {"1", "true", "yes", "ha"}
SOURCE_LABELS = dict(PriceChange.SOURCE_CHOICES)


def person_name(user):
    if user is None:
        return ""
    full = " ".join(part for part in (user.first_name, user.last_name) if part).strip()
    return full or user.username or user.phone_number or ""


def markup(price, cost):
    """How much the price is above the cost, in percent (None without a cost)."""
    if price is None or cost is None or cost <= 0:
        return None
    return ((price - cost) * 100 / cost).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def text(value):
    return None if value is None else str(value)


class _PriceView(CatalogAPIView):
    def cost_allowed(self):
        return PermissionService.has_permission(
            self.request.user, COST_PERMISSION, tenant=self.tenant, employee=self.employee
        )

    def wholesale2_allowed(self):
        return wholesale.can_see(self.request)


def scoped_variants(tenant, params):
    variants = ProductVariant.objects.filter(tenant=tenant, is_active=True, product__is_active=True)
    currency = (params.get("currency") or "").upper()
    if currency:
        if currency not in {"UZS", "USD"}:
            raise ValidationError({"currency": "UZS yoki USD."})
        variants = variants.filter(product__category__currency=currency)
    category = positive_id(params.get("category"), "category")
    if category:
        variants = variants.filter(Q(product__category_id=category) | Q(product__category__parent_id=category))
    search = (params.get("search") or "").strip()
    if search:
        variants = variants.filter(
            Q(product__name__icontains=search)
            | Q(name__icontains=search)
            | Q(sku__icontains=search)
            | Q(barcode__icontains=search)
        )
    if (params.get("in_stock") or "").lower() in TRUE:
        variants = variants.filter(stock__quantity__gt=0)
    return variants


LIST_PARAMETERS = [
    OpenApiParameter("search", str, description="Name, SKU, code or barcode."),
    OpenApiParameter("category", int, description="A category with its subcategories."),
    OpenApiParameter("currency", str, enum=["UZS", "USD"]),
    OpenApiParameter("in_stock", bool, description="Only products with stock."),
    OpenApiParameter("page", int),
    OpenApiParameter("page_size", int, description="Up to 100."),
]


class PriceTableView(_PriceView):
    """GET /api/v1/catalog/prices/ -- the revaluation table: active products with their sale prices
    (Sotuv narxi, Ulgurji 1 and, with its permission, Ulgurji 2), stock, and (with the cost
    permission) the last purchase price and the markup."""

    permission_classes = [HasEmployeePermission]
    required_permission = "catalog.change_product"

    @extend_schema(parameters=LIST_PARAMETERS, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        last = PriceChange.objects.filter(product_variant=OuterRef("pk")).order_by("-created_at", "-pk")
        variants = (
            scoped_variants(self.tenant, request.query_params)
            .select_related("product__category", "stock")
            .annotate(last_changed_at=Subquery(last.values("created_at")[:1]))
            .order_by("product__name", "name", "pk")
        )
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(variants, request)
        with_cost = self.cost_allowed()
        with_wholesale2 = self.wholesale2_allowed()
        rows = []
        for variant in page:
            stock = getattr(variant, "stock", None)
            row = {
                "id": variant.pk,
                "product": variant.product_id,
                "product_name": variant.product.name,
                "variant_name": variant.name,
                "sku": variant.sku,
                "barcode": variant.barcode,
                "unit": variant.unit,
                "currency": variant.currency,
                "category_name": variant.product.category.name,
                "price_partner": str(variant.price_partner),
                "price_min": str(variant.price_min),
                "price_recommended": str(variant.price_recommended),
                "stock_quantity": str(stock.quantity) if stock else "0.000",
                "last_changed_at": variant.last_changed_at,
            }
            if not with_wholesale2:
                del row["price_min"]
            if with_cost:
                cost = stock.last_cost_price if stock else None
                row["last_cost"] = text(cost)
                row["markup"] = text(markup(variant.price_recommended, cost))
            rows.append(row)
        return paginator.get_paginated_response(rows)


class SeenPricesSerializer(serializers.Serializer):
    price_partner = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)
    price_min = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)
    price_recommended = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, allow_null=True)


class RevalueLineSerializer(serializers.Serializer):
    variant_id = serializers.IntegerField(min_value=1)
    price_partner = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    price_min = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    price_recommended = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    seen = SeenPricesSerializer(required=False, help_text="The prices shown when the table was opened.")


class RevalueSerializer(serializers.Serializer):
    lines = RevalueLineSerializer(many=True, allow_empty=False, max_length=MAX_REVALUE_LINES)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")


class RevalueResultSerializer(serializers.Serializer):
    batch = serializers.UUIDField(allow_null=True)
    changed = serializers.IntegerField()
    unchanged = serializers.IntegerField()
    changed_ids = serializers.ListField(child=serializers.IntegerField())


class PriceRevalueView(_PriceView):
    """POST /api/v1/catalog/prices/revalue/ -- new prices for up to 500 products at once.

    All or nothing. 409 with ``conflicts`` (product ids) and ``current`` (their prices now) when
    someone changed one of those prices after the table was opened."""

    permission_classes = [HasEmployeePermission]
    required_permission = "catalog.change_product"

    @extend_schema(request=RevalueSerializer, responses={200: RevalueResultSerializer})
    def post(self, request):
        serializer = RevalueSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if not self.wholesale2_allowed():
            # Ulgurji 2 is changed only by those who may see it.
            for line in data["lines"]:
                line.pop("price_min", None)
                if line.get("seen"):
                    line["seen"].pop("price_min", None)
        try:
            result = PriceService.revalue(
                tenant=self.tenant, actor=request.user, lines=data["lines"], note=data["note"], request=request
            )
        except PriceConflict as exc:
            current = exc.current
            if not self.wholesale2_allowed():
                current = {
                    key: {field: value for field, value in prices.items() if field != wholesale.FIELD}
                    for key, prices in current.items()
                }
            return Response(
                {"detail": str(exc), "conflicts": exc.variant_ids, "current": current},
                status=status.HTTP_409_CONFLICT,
            )
        except PriceServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(result)


HISTORY_PARAMETERS = [
    OpenApiParameter("variant", int, description="One product."),
    OpenApiParameter("search", str, description="Name, SKU, code or barcode."),
    OpenApiParameter("category", int, description="A category with its subcategories."),
    OpenApiParameter("source", str, enum=list(SOURCE_LABELS)),
    OpenApiParameter("batch", str, description="One revaluation, intake or import."),
    OpenApiParameter("date_from", OpenApiTypes.DATE, description="First shop day."),
    OpenApiParameter("date_to", OpenApiTypes.DATE, description="Last shop day."),
]


def history_rows(tenant, params, with_wholesale2=True):
    changes = PriceChange.objects.filter(tenant=tenant).select_related(
        "product_variant__product__category", "changed_by"
    )
    if not with_wholesale2:
        # A change of Ulgurji 2 alone is not news to someone who may not see that price.
        from django.db.models import F

        changes = changes.exclude(
            Q(old_partner=F("new_partner")) & Q(old_recommended=F("new_recommended"))
        )
    variant = positive_id(params.get("variant"), "variant")
    if variant:
        changes = changes.filter(product_variant_id=variant)
    category = positive_id(params.get("category"), "category")
    if category:
        changes = changes.filter(
            Q(product_variant__product__category_id=category)
            | Q(product_variant__product__category__parent_id=category)
        )
    search = (params.get("search") or "").strip()
    if search:
        changes = changes.filter(
            Q(product_variant__product__name__icontains=search)
            | Q(product_variant__name__icontains=search)
            | Q(product_variant__sku__icontains=search)
            | Q(product_variant__barcode__icontains=search)
            | Q(reference__icontains=search)
        )
    source = params.get("source")
    if source:
        if source not in SOURCE_LABELS:
            raise ValidationError({"source": "Noma’lum manba."})
        changes = changes.filter(source=source)
    batch = params.get("batch")
    if batch:
        try:
            batch = serializers.UUIDField().run_validation(batch)
        except serializers.ValidationError as exc:
            raise ValidationError({"batch": exc.detail}) from exc
        changes = changes.filter(batch=batch)
    date_from, date_to = day_range(params)
    if date_from:
        changes = changes.filter(created_at__date__gte=date_from)
    if date_to:
        changes = changes.filter(created_at__date__lte=date_to)
    return changes.order_by("-created_at", "-pk")


def history_payload(change, with_cost, with_wholesale2=True):
    variant = change.product_variant
    row = {
        "id": change.pk,
        "changed_at": change.created_at,
        "product_variant": variant.pk,
        "product_name": variant.product.name,
        "variant_name": variant.name,
        "sku": variant.sku,
        "unit": variant.unit,
        "currency": variant.currency,
        "source": change.source,
        "source_label": SOURCE_LABELS.get(change.source, change.source),
        "reference": change.reference,
        "note": change.note,
        "batch": str(change.batch) if change.batch else None,
        "changed_by_name": acting_name(change.changed_by, change.tenant_id, change.created_at, fallback="") if change.changed_by_id else person_name(None),
        "old_partner": text(change.old_partner),
        "new_partner": text(change.new_partner),
        "old_min": text(change.old_min),
        "new_min": text(change.new_min),
        "old_recommended": text(change.old_recommended),
        "new_recommended": text(change.new_recommended),
    }
    if not with_wholesale2:
        del row["old_min"], row["new_min"]
    if with_cost:
        row["cost_price"] = text(change.cost_price)
        row["markup"] = text(markup(change.new_recommended, change.cost_price))
    return row


class PriceHistoryView(_PriceView):
    """GET /api/v1/catalog/prices/history/ -- every price change, newest first."""

    permission_classes = [HasEmployeePermission]
    required_permission = "catalog.view_product"

    @extend_schema(parameters=[*HISTORY_PARAMETERS, *LIST_PARAMETERS[4:]], responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        with_wholesale2 = self.wholesale2_allowed()
        changes = history_rows(self.tenant, request.query_params, with_wholesale2)
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(changes, request)
        with_cost = self.cost_allowed()
        return paginator.get_paginated_response(
            [history_payload(change, with_cost, with_wholesale2) for change in page]
        )


class PriceHistoryExportView(_PriceView):
    """GET /api/v1/catalog/prices/history/export/ -- the history with the list's filters, as Excel
    (owner only)."""

    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = "catalog.view_product"
    http_method_names = ["get", "head", "options"]

    @extend_schema(parameters=HISTORY_PARAMETERS, responses={(200, XLSX_MIME): OpenApiTypes.BINARY})
    def get(self, request):
        params = request.query_params
        changes = history_rows(self.tenant, params)
        if changes.count() > MAX_EXPORT_ROWS:
            raise ValidationError("Eksport 20 000 qatordan oshdi. Sana yoki boshqa filtrlarni toraytiring.")
        with_cost = self.cost_allowed()
        headers = [
            "Vaqt (Toshkent)", "Tovar", "Variant", "SKU", "Birlik", "Valyuta", "Manba", "Hujjat",
            "Sotuv narxi (eski)", "Sotuv narxi (yangi)", "Ulgurji 1 (eski)", "Ulgurji 1 (yangi)",
            "Ulgurji 2 (eski)", "Ulgurji 2 (yangi)",
        ]
        if with_cost:
            headers += ["Asl narx", "Ustama"]
        headers += ["Xodim", "Izoh"]

        def row(change):
            variant = change.product_variant
            values = [
                change.created_at,
                variant.product.name,
                variant.name,
                variant.sku,
                variant.unit,
                variant.currency,
                SOURCE_LABELS.get(change.source, change.source),
                change.reference,
                change.old_recommended,
                change.new_recommended,
                change.old_partner,
                change.new_partner,
                change.old_min,
                change.new_min,
            ]
            if with_cost:
                rate = markup(change.new_recommended, change.cost_price)
                values += [change.cost_price, rate / 100 if rate is not None else None]
            values += [acting_name(change.changed_by, change.tenant_id, change.created_at, fallback="") if change.changed_by_id else "", change.note]
            return values

        details = []
        variant_id = positive_id(params.get("variant"), "variant")
        if variant_id:
            variant = get_object_or_404(ProductVariant.objects.select_related("product"), pk=variant_id, tenant=self.tenant)
            details.append(("Tovar", f"{variant.product.name} ({variant.name})"))
        if params.get("source") in SOURCE_LABELS:
            details.append(("Manba", SOURCE_LABELS[params["source"]]))
        if params.get("search"):
            details.append(("Qidiruv", params["search"].strip()))
        date_from, date_to = day_range(params)
        if date_from or date_to:
            first = f"{date_from:%d.%m.%Y}" if date_from else "boshidan"
            last = f"{date_to:%d.%m.%Y}" if date_to else "bugungacha"
            details.append(("Davr", f"{first} – {last}"))
        money = [header for header in headers if "narx" in header.lower() or header.startswith("Ulgurji")]
        return excel_response(
            headers,
            (row(change) for change in changes.iterator(chunk_size=2000)),
            "ilbi-narx-tarixi.xlsx",
            "Narx tarixi",
            formats={"SKU": "@", **dict.fromkeys(money, MONEY_FORMAT), "Ustama": PERCENT_FORMAT},
            widths={"Vaqt (Toshkent)": 20, "Tovar": 34, "Variant": 20, "Manba": 16, "Hujjat": 14, "Xodim": 22,
                    "Izoh": 30},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Narx tarixi",
                "scope": "Joriy filtrlarga mos barcha narx o‘zgarishlari",
                "details": details,
            },
        )

