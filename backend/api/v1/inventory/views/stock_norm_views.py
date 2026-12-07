"""Stock norms (F-09): a product's minimum and delivery days, and the shop's planning rule.

Reading needs ``inventory.view_stock``; changing needs ``inventory.manage_stock_norms``. The norms
live on the server only, so the desktop forwards these routes live (``LIVE_ONLY_PREFIXES``).
"""

from decimal import Decimal

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response

from api.permissions import HasEmployeePermission
from apps.accounts.services.permission_service import PermissionService
from apps.analytics.services.stock_analysis_service import StockPlanner, variant_rows
from apps.catalog.models import ProductVariant
from apps.inventory.models import Stock
from apps.inventory.models.stock_norm_model import MAX_COVER_DAYS, MAX_HISTORY_DAYS, MAX_LEAD_DAYS, MIN_HISTORY_DAYS
from apps.inventory.services.stock_norm_service import (
    UNCHANGED,
    StockNormError,
    StockNormService,
    planning_settings,
)

from ._base import InventoryAPIView

MANAGE_PERMISSION = "inventory.manage_stock_norms"
MAX_BULK = 500


class PlanningSettingsSerializer(serializers.Serializer):
    """Send only the settings to change."""

    history_days = serializers.IntegerField(min_value=MIN_HISTORY_DAYS, max_value=MAX_HISTORY_DAYS, required=False)
    lead_days = serializers.IntegerField(min_value=0, max_value=MAX_LEAD_DAYS, required=False)
    cover_days = serializers.IntegerField(min_value=1, max_value=MAX_COVER_DAYS, required=False)

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError("O‘zgartiriladigan sozlamani yuboring.")
        return attrs


class PlanningSettingsOutputSerializer(serializers.Serializer):
    history_days = serializers.IntegerField()
    lead_days = serializers.IntegerField()
    cover_days = serializers.IntegerField()
    can_manage = serializers.BooleanField()
    norms_count = serializers.IntegerField()


class StockNormInputSerializer(serializers.Serializer):
    """A field left out stays as it is; ``null`` clears it (back to the shop-wide rule)."""

    min_quantity = serializers.DecimalField(
        max_digits=14, decimal_places=3, min_value=Decimal("0"), allow_null=True, required=False
    )
    lead_days = serializers.IntegerField(min_value=0, max_value=MAX_LEAD_DAYS, allow_null=True, required=False)

    def validate(self, attrs):
        if not attrs:
            raise serializers.ValidationError("Minimal qoldiq yoki yetkazib berish kunlarini yuboring.")
        return attrs


class StockNormBulkItemSerializer(StockNormInputSerializer):
    product_variant_id = serializers.IntegerField(min_value=1)


class StockNormBulkSerializer(serializers.Serializer):
    items = StockNormBulkItemSerializer(many=True, allow_empty=False, max_length=MAX_BULK)


class StockNormBulkOutputSerializer(serializers.Serializer):
    updated = serializers.IntegerField()


class StockNormOutputSerializer(serializers.Serializer):
    product_variant_id = serializers.IntegerField()
    name = serializers.CharField()
    unit = serializers.CharField()
    stock = serializers.DecimalField(max_digits=14, decimal_places=3)
    min_quantity = serializers.DecimalField(max_digits=14, decimal_places=3, allow_null=True)
    lead_days = serializers.IntegerField(allow_null=True)
    default_lead_days = serializers.IntegerField()
    cover_days = serializers.IntegerField()
    history_days = serializers.IntegerField()
    average = serializers.DecimalField(max_digits=14, decimal_places=3)
    norm = serializers.DecimalField(max_digits=14, decimal_places=3)
    order = serializers.DecimalField(max_digits=14, decimal_places=3)
    days_left = serializers.DecimalField(max_digits=14, decimal_places=1, allow_null=True)
    can_manage = serializers.BooleanField()


def can_manage(view, request):
    return PermissionService.has_permission(request.user, MANAGE_PERMISSION, tenant=view.tenant, employee=view.employee)


def norm_payload(view, request, variant_id):
    """One product's norm with the numbers it gives today, for the edit form."""
    variants = ProductVariant.objects.filter(tenant=view.tenant, pk=variant_id)
    meta = variant_rows(variants)[variant_id]
    currency = ProductVariant.objects.select_related("product__category").get(pk=variant_id).currency
    planner = StockPlanner(view.tenant, currency, variants, today=timezone.localdate())
    stock = Stock.objects.filter(tenant=view.tenant, product_variant_id=variant_id).values_list("quantity", flat=True).first()
    stock = stock if stock is not None else Decimal("0")
    numbers = planner.numbers(variant_id, meta, stock)
    name = meta["product_name"]
    if meta["variant_name"] and meta["variant_name"].lower() != "standart" and meta["variant_name"] != name:
        name = f"{name} ({meta['variant_name']})"
    return {
        "product_variant_id": variant_id,
        "name": name,
        "unit": meta["unit"],
        "stock": stock,
        "min_quantity": numbers["min_quantity"],
        "lead_days": numbers["own_lead_days"],
        "default_lead_days": planner.settings.lead_days,
        "cover_days": planner.settings.cover_days,
        "history_days": planner.settings.history_days,
        "average": numbers["average"],
        "norm": numbers["norm"],
        "order": numbers["order"],
        "days_left": numbers["days_left"],
        "can_manage": can_manage(view, request),
    }


class PlanningSettingsView(InventoryAPIView):
    """The shop's planning rule: sales history, default delivery days, days an order covers."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_stock", "PATCH": MANAGE_PERMISSION}

    def payload(self, request, row):
        from apps.inventory.models import StockNorm

        return {
            "history_days": row.history_days,
            "lead_days": row.lead_days,
            "cover_days": row.cover_days,
            "can_manage": can_manage(self, request),
            "norms_count": StockNorm.objects.filter(tenant=self.tenant, min_quantity__isnull=False).count(),
        }

    @extend_schema(request=None, responses={200: PlanningSettingsOutputSerializer})
    def get(self, request):
        return Response(PlanningSettingsOutputSerializer(self.payload(request, planning_settings(self.tenant))).data)

    @extend_schema(request=PlanningSettingsSerializer, responses={200: PlanningSettingsOutputSerializer})
    def patch(self, request):
        serializer = PlanningSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        row = StockNormService.update_settings(self.tenant, actor=request.user, **serializer.validated_data)
        return Response(PlanningSettingsOutputSerializer(self.payload(request, row)).data)


class StockNormDetailView(InventoryAPIView):
    """One product's minimum and delivery days, with the average, norm and order they give."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_stock", "PUT": MANAGE_PERMISSION}

    @extend_schema(request=None, responses={200: StockNormOutputSerializer})
    def get(self, request, product_variant_id):
        get_object_or_404(ProductVariant, pk=product_variant_id, tenant=self.tenant)
        return Response(StockNormOutputSerializer(norm_payload(self, request, product_variant_id)).data)

    @extend_schema(request=StockNormInputSerializer, responses={200: StockNormOutputSerializer})
    def put(self, request, product_variant_id):
        get_object_or_404(ProductVariant, pk=product_variant_id, tenant=self.tenant)
        serializer = StockNormInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            StockNormService.set_norm(
                self.tenant, product_variant_id, actor=request.user,
                min_quantity=data.get("min_quantity", UNCHANGED), lead_days=data.get("lead_days", UNCHANGED),
            )
        except StockNormError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(StockNormOutputSerializer(norm_payload(self, request, product_variant_id)).data)


class StockNormBulkView(InventoryAPIView):
    """Set many products' norms at once (all or none), up to 500."""

    permission_classes = [HasEmployeePermission]
    required_permission = MANAGE_PERMISSION

    @extend_schema(request=StockNormBulkSerializer, responses={200: StockNormBulkOutputSerializer})
    def post(self, request):
        serializer = StockNormBulkSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        items = serializer.validated_data["items"]
        seen = set()
        for item in items:
            if item["product_variant_id"] in seen:
                return Response({"detail": "Bitta tovar ro‘yxatda ikki marta kelgan."}, status=status.HTTP_400_BAD_REQUEST)
            seen.add(item["product_variant_id"])
        try:
            with transaction.atomic():
                for item in items:
                    StockNormService.set_norm(
                        self.tenant, item["product_variant_id"], actor=request.user,
                        min_quantity=item.get("min_quantity", UNCHANGED), lead_days=item.get("lead_days", UNCHANGED),
                    )
        except StockNormError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"updated": len(items)})
