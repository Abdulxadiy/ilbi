"""Promotions (F-11): the shop's list, and what the till asks about a cart.

``sales/promotions/`` manages them (``sales.manage_promotions``); the rows live on the server
only, so the desktop forwards it live (``LIVE_ONLY_PREFIXES``). ``sales/pos-promotions/`` and
its ``quote/`` are what the till reads (``sales.add_sale``); they are GETs, so a desktop
register answers them itself from the promotions the cloud last sent it.
"""

from decimal import Decimal, InvalidOperation

from django.db.models import Q
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response

from api.permissions import HasEmployeePermission
from apps.accounts.services.deputy_service import acting_name
from apps.core import event_clock
from apps.sales import promotions as promos
from apps.sales.models import Promotion
from apps.sales.services.promotion_service import PromotionService, PromotionServiceError
from apps.sales.services.sale_service import variant_label

from ._base import SalesAPIView

MAX_QUOTE_LINES = 100
STATUS_LABELS = {
    "running": "Amalda", "scheduled": "Boshlanmagan", "ended": "Tugagan", "stopped": "To‘xtatilgan",
}


class PromotionInputSerializer(serializers.Serializer):
    """A field left out of a PATCH stays as it is."""

    name = serializers.CharField(max_length=120)
    kind = serializers.ChoiceField(choices=list(promos.KINDS))
    is_active = serializers.BooleanField(required=False)
    starts_on = serializers.DateField(required=False, allow_null=True)
    ends_on = serializers.DateField(required=False, allow_null=True)
    buy_variant = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    buy_quantity = serializers.IntegerField(min_value=1, max_value=1000, required=False, allow_null=True)
    gift_variant = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    gift_quantity = serializers.IntegerField(min_value=1, max_value=1000, required=False, allow_null=True)
    times_per_receipt = serializers.IntegerField(min_value=1, max_value=1000, required=False, allow_null=True)
    percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal("0.01"), max_value=Decimal("99.99"),
        required=False, allow_null=True,
    )
    scope = serializers.ChoiceField(
        choices=[promos.SCOPE_ALL, promos.SCOPE_CATEGORY, promos.SCOPE_PRODUCTS], required=False
    )
    category = serializers.IntegerField(min_value=1, required=False, allow_null=True)
    variants = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, max_length=promos.MAX_PRODUCTS
    )
    min_total = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), required=False, allow_null=True
    )


class PromotionRefSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()


class PromotionStatsSerializer(serializers.Serializer):
    receipts = serializers.IntegerField()
    off = serializers.DecimalField(max_digits=16, decimal_places=2)
    free_quantity = serializers.DecimalField(max_digits=16, decimal_places=3)


class PromotionOutputSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    name = serializers.CharField()
    kind = serializers.CharField()
    kind_display = serializers.CharField()
    is_active = serializers.BooleanField()
    status = serializers.CharField()
    status_display = serializers.CharField()
    starts_on = serializers.DateField(allow_null=True)
    ends_on = serializers.DateField(allow_null=True)
    text = serializers.CharField()
    buy_variant = PromotionRefSerializer(allow_null=True)
    buy_quantity = serializers.IntegerField(allow_null=True)
    gift_variant = PromotionRefSerializer(allow_null=True)
    gift_quantity = serializers.IntegerField(allow_null=True)
    times_per_receipt = serializers.IntegerField(allow_null=True)
    percent = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)
    scope = serializers.CharField()
    category = PromotionRefSerializer(allow_null=True)
    variants = PromotionRefSerializer(many=True)
    min_total = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    stats = PromotionStatsSerializer()
    created_at = serializers.DateTimeField()
    updated_at = serializers.DateTimeField()
    updated_by_name = serializers.CharField(allow_null=True)


def promotion_status(row, today):
    if not row.is_active:
        return "stopped"
    if row.ends_on is not None and row.ends_on < today:
        return "ended"
    if row.starts_on is not None and row.starts_on > today:
        return "scheduled"
    return "running"


def _ref(variant):
    return {"id": variant.pk, "name": variant_label(variant)} if variant else None


def promotion_rows(tenant, rows):
    rows = list(rows)
    today = event_clock.localdate()
    stats = PromotionService.stats(tenant, [row.pk for row in rows])
    empty = {"receipts": 0, "off": Decimal("0.00"), "free_quantity": Decimal("0.000")}
    result = []
    for row in rows:
        variants = list(row.variants.all())
        names = {variant.pk: variant_label(variant) for variant in (row.buy_variant, row.gift_variant) if variant}
        state = promotion_status(row, today)
        result.append({
            "id": row.pk, "name": row.name, "kind": row.kind, "kind_display": row.get_kind_display(),
            "is_active": row.is_active, "status": state, "status_display": STATUS_LABELS[state],
            "starts_on": row.starts_on, "ends_on": row.ends_on,
            "text": promos.describe(promos.rule_from_row(row), names),
            "buy_variant": _ref(row.buy_variant), "buy_quantity": row.buy_quantity,
            "gift_variant": _ref(row.gift_variant), "gift_quantity": row.gift_quantity,
            "times_per_receipt": row.times_per_receipt, "percent": row.percent, "scope": row.scope,
            "category": {"id": row.category.pk, "name": row.category.name} if row.category else None,
            "variants": [_ref(variant) for variant in variants], "min_total": row.min_total,
            "stats": stats.get(row.pk, empty), "created_at": row.created_at, "updated_at": row.updated_at,
            "updated_by_name": acting_name(row.updated_by, row.tenant_id, row.updated_at) if row.updated_by else None,
        })
    return result


def _queryset(tenant):
    return Promotion.objects.filter(tenant=tenant).select_related(
        "buy_variant__product", "gift_variant__product", "category", "updated_by"
    ).prefetch_related("variants__product")


class PromotionListCreateView(SalesAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": promos.PERMISSION, "POST": promos.PERMISSION}

    @extend_schema(
        parameters=[
            OpenApiParameter("holat", str, required=False, description="running, scheduled, ended yoki stopped"),
            OpenApiParameter("q", str, required=False, description="Nomidan qidirish"),
        ],
        responses={200: PromotionOutputSerializer(many=True)},
    )
    def get(self, request):
        rows = _queryset(self.tenant)
        query = (request.query_params.get("q") or "").strip()
        if query:
            rows = rows.filter(Q(name__icontains=query))
        wanted = request.query_params.get("holat")
        result = promotion_rows(self.tenant, rows[:500])
        if wanted in STATUS_LABELS:
            result = [row for row in result if row["status"] == wanted]
        order = {"running": 0, "scheduled": 1, "stopped": 2, "ended": 3}
        result.sort(key=lambda row: (order[row["status"]], -row["id"]))
        return Response(PromotionOutputSerializer(result, many=True).data)

    @extend_schema(request=PromotionInputSerializer, responses={201: PromotionOutputSerializer})
    def post(self, request):
        serializer = PromotionInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        variants = data.pop("variants", None)
        try:
            row = PromotionService.create(self.tenant, actor=request.user, data=data, variants=variants)
        except PromotionServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        out = promotion_rows(self.tenant, [_queryset(self.tenant).get(pk=row.pk)])[0]
        return Response(PromotionOutputSerializer(out).data, status=status.HTTP_201_CREATED)


class PromotionDetailView(SalesAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": promos.PERMISSION, "PATCH": promos.PERMISSION, "DELETE": promos.PERMISSION}

    def _row(self, pk):
        return get_object_or_404(_queryset(self.tenant), pk=pk)

    @extend_schema(responses={200: PromotionOutputSerializer})
    def get(self, request, pk):
        return Response(PromotionOutputSerializer(promotion_rows(self.tenant, [self._row(pk)])[0]).data)

    @extend_schema(request=PromotionInputSerializer, responses={200: PromotionOutputSerializer})
    def patch(self, request, pk):
        row = self._row(pk)
        serializer = PromotionInputSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        variants = data.pop("variants", None)
        try:
            PromotionService.update(row, actor=request.user, data=data, variants=variants)
        except PromotionServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(PromotionOutputSerializer(promotion_rows(self.tenant, [self._row(pk)])[0]).data)

    @extend_schema(request=None, responses={204: None})
    def delete(self, request, pk):
        row = self._row(pk)
        try:
            PromotionService.delete(row, actor=request.user)
        except PromotionServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PosPromotionListView(SalesAPIView):
    """The promotions running today, for the till."""

    permission_classes = [HasEmployeePermission]
    required_permission = "sales.add_sale"

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return Response({"date": event_clock.localdate(), "promotions": promos.till_list(self.tenant)})


def parse_cart(text):
    """``variant:quantity[:price],…`` as the till sends it; None when it does not read."""
    rows, seen = [], set()
    for part in (text or "").split(","):
        part = part.strip()
        if not part:
            continue
        pieces = part.split(":")
        if len(pieces) not in (2, 3):
            return None
        try:
            variant = int(pieces[0])
            quantity = Decimal(pieces[1])
            price = Decimal(pieces[2]) if len(pieces) == 3 and pieces[2] else None
        except (ValueError, InvalidOperation):
            return None
        if (
            variant < 1 or variant in seen or not quantity.is_finite() or quantity <= 0
            or quantity != quantity.quantize(Decimal("0.001"))
            or (price is not None and (not price.is_finite() or price <= 0 or price != price.quantize(Decimal("0.01"))))
        ):
            return None
        seen.add(variant)
        rows.append((variant, quantity, price))
    return rows


class PosPromotionQuoteView(SalesAPIView):
    """What a cart gets from the running promotions; the till sends ``claim`` back with the sale."""

    permission_classes = [HasEmployeePermission]
    required_permission = "sales.add_sale"

    @extend_schema(
        parameters=[
            OpenApiParameter("items", str, required=True, description="variant:miqdor[:narx], vergul bilan"),
            OpenApiParameter("partner", bool, required=False, description="Hamkor savdosi: aksiya yo‘q"),
        ],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        rows = parse_cart(request.query_params.get("items"))
        if rows is None:
            return Response({"detail": "Savat noto‘g‘ri yuborildi."}, status=status.HTTP_400_BAD_REQUEST)
        if len(rows) > MAX_QUOTE_LINES:
            return Response({"detail": "Bitta chekda ko‘pi bilan 100 ta tovar bo‘lishi mumkin."}, status=status.HTTP_400_BAD_REQUEST)
        partner = request.query_params.get("partner") in {"1", "true", "True"}
        return Response(promos.quote(self.tenant, rows, partner=partner))
