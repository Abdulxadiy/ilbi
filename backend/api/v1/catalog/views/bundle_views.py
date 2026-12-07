"""Bundles (F-12): the list of bundles, and writing one's recipe.

Reading needs "Mahsulotlarni ko‘rish" (``catalog.view_product``), writing needs
"Mahsulotni tahrirlash" (``catalog.change_product``) — the same permissions as the product
itself, since a bundle *is* a product and its recipe says what it is. What the shop paid
for the components is shown only with ``catalog.view_cost_price``.

Recipes live on the server only, so the desktop forwards these routes live
(``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``). Assembling and taking apart happen
through warehouse documents (``inventory/documents/``), not here.
"""

from decimal import Decimal, InvalidOperation

from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination
from api.permissions import HasEmployeePermission
from api.query_params import positive_id
from apps.accounts.services.permission_service import PermissionService
from apps.catalog.models import BundleRecipe
from apps.catalog.services.bundle_service import (
    MAX_LINES,
    BundleService,
    BundleServiceError,
    buildable,
    stock_of,
)

from ._base import CatalogAPIView

COST_PERMISSION = "catalog.view_cost_price"
WRITE = "catalog.change_product"
READ = "catalog.view_product"


class BundleLineInputSerializer(serializers.Serializer):
    product_variant = serializers.IntegerField(min_value=1)
    quantity = serializers.DecimalField(max_digits=12, decimal_places=3, min_value=Decimal("0.001"))


class BundleWriteSerializer(serializers.Serializer):
    variant_id = serializers.IntegerField(min_value=1, required=False)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True)
    is_active = serializers.BooleanField(required=False)
    lines = BundleLineInputSerializer(many=True, required=False)

    def validate_lines(self, value):
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"To‘plam tarkibi {MAX_LINES} qatordan oshmasin.")
        return value


def _quantity(value):
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal("0")


class _BundleView(CatalogAPIView):
    def cost_allowed(self):
        return PermissionService.has_permission(
            self.request.user, COST_PERMISSION, tenant=self.tenant, employee=self.employee
        )

    def row(self, recipe, *, stock=None, costs=None, with_cost=False):
        """One bundle: its product, its components, and how many could be made now."""
        variant = recipe.product_variant
        lines = list(recipe.lines.all())
        components = []
        for line in lines:
            component = line.product_variant
            held = (stock or {}).get(component.pk)
            row = {
                "variant": component.pk,
                "product_name": component.product.name,
                "variant_name": component.name,
                "name": str(component),
                "sku": component.sku,
                "unit": component.unit,
                "quantity": str(line.quantity),
                "stock": str(held if held is not None else Decimal("0")),
            }
            if with_cost:
                cost = (costs or {}).get(component.pk)
                row["cost_price"] = str(cost) if cost is not None else None
            components.append(row)
        payload = {
            "id": recipe.pk,
            "variant": variant.pk,
            "product_name": variant.product.name,
            "variant_name": variant.name,
            "name": str(variant),
            "sku": variant.sku,
            "unit": variant.unit,
            "currency": variant.currency,
            "stock": str((stock or {}).get(variant.pk) or Decimal("0")),
            "is_active": recipe.is_active,
            "note": recipe.note,
            "revision": recipe.revision,
            "components": components,
            "buildable": buildable(self.tenant, recipe, stock=stock),
            "updated_at": recipe.updated_at,
            "updated_by_name": _person(recipe.updated_by),
        }
        if with_cost:
            total = Decimal("0")
            known = True
            for line in lines:
                cost = (costs or {}).get(line.product_variant_id)
                if cost is None:
                    known = False
                    break
                total += line.quantity * cost
            payload["cost_price"] = str(total.quantize(Decimal("0.01"))) if known else None
        return payload

    def context_for(self, recipes):
        """Stock and last cost for every component (and bundle) these recipes name."""
        from apps.inventory.models import Stock

        ids = set()
        for recipe in recipes:
            ids.add(recipe.product_variant_id)
            ids.update(line.product_variant_id for line in recipe.lines.all())
        rows = Stock.objects.filter(tenant=self.tenant, product_variant_id__in=ids).values_list(
            "product_variant_id", "quantity", "last_cost_price"
        )
        stock = {variant: quantity for variant, quantity, _ in rows}
        costs = {variant: cost for variant, _, cost in rows}
        return stock, costs

    def recipes(self):
        return BundleRecipe.objects.filter(tenant=self.tenant).select_related(
            "product_variant__product", "updated_by"
        ).prefetch_related("lines__product_variant__product")


def _person(user):
    if user is None:
        return ""
    full = " ".join(part for part in (user.first_name, user.last_name) if part).strip()
    return full or user.username or user.phone_number or ""


class BundleListCreateView(_BundleView):
    """GET /api/v1/catalog/bundles/ — the shop's bundles with their recipes;
    POST — a recipe for a product that does not have one yet."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": READ, "POST": WRITE}

    @extend_schema(
        parameters=[
            OpenApiParameter("search", str, description="Bundle name, SKU or code."),
            OpenApiParameter("variant", int, description="One bundle by its product variant."),
            OpenApiParameter("active", bool, description="Only running (or only stopped) recipes."),
            OpenApiParameter("page", int),
            OpenApiParameter("page_size", int, description="Up to 100."),
        ],
        responses={200: OpenApiTypes.OBJECT},
    )
    def get(self, request):
        recipes = self.recipes()
        search = (request.query_params.get("search") or "").strip()
        if search:
            recipes = recipes.filter(
                product_variant__product__name__icontains=search
            ) | recipes.filter(product_variant__sku__icontains=search) | recipes.filter(
                product_variant__code__icontains=search
            )
        variant = positive_id(request.query_params.get("variant"), "variant")
        if variant:
            recipes = recipes.filter(product_variant_id=variant)
        active = (request.query_params.get("active") or "").lower()
        if active in {"1", "true", "yes", "ha"}:
            recipes = recipes.filter(is_active=True)
        elif active in {"0", "false", "no", "yoq"}:
            recipes = recipes.filter(is_active=False)
        recipes = recipes.order_by("product_variant__product__name", "product_variant__name", "pk")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(recipes, request)
        stock, costs = self.context_for(page)
        with_cost = self.cost_allowed()
        rows = [self.row(recipe, stock=stock, costs=costs, with_cost=with_cost) for recipe in page]
        return paginator.get_paginated_response(rows)

    @extend_schema(request=BundleWriteSerializer, responses={201: OpenApiTypes.OBJECT})
    def post(self, request):
        data = _validated(request)
        if not data.get("variant_id"):
            raise ValidationError({"variant_id": "To‘plam tovarini tanlang."})
        try:
            recipe = BundleService.create(
                self.tenant,
                actor=request.user,
                variant_id=data["variant_id"],
                lines=[
                    {"product_variant": line["product_variant"], "quantity": line["quantity"]}
                    for line in data.get("lines", [])
                ],
                note=data.get("note", ""),
                is_active=data.get("is_active", True),
            )
        except BundleServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self._rendered(recipe), status=status.HTTP_201_CREATED)

    def _rendered(self, recipe):
        recipe = self.recipes().get(pk=recipe.pk)
        stock, costs = self.context_for([recipe])
        return self.row(recipe, stock=stock, costs=costs, with_cost=self.cost_allowed())


class BundleDetailView(_BundleView):
    """GET one bundle, PATCH its recipe, DELETE a recipe no document has used."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": READ, "PATCH": WRITE, "DELETE": WRITE}

    def get_recipe(self, pk):
        return get_object_or_404(self.recipes(), pk=pk)

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request, pk):
        recipe = self.get_recipe(pk)
        stock, costs = self.context_for([recipe])
        return Response(self.row(recipe, stock=stock, costs=costs, with_cost=self.cost_allowed()))

    @extend_schema(request=BundleWriteSerializer, responses={200: OpenApiTypes.OBJECT})
    def patch(self, request, pk):
        recipe = self.get_recipe(pk)
        data = _validated(request)
        lines = None
        if "lines" in data:
            lines = [
                {"product_variant": line["product_variant"], "quantity": line["quantity"]}
                for line in data["lines"]
            ]
        try:
            recipe = BundleService.update(
                recipe,
                actor=request.user,
                lines=lines,
                note=data.get("note") if "note" in data else None,
                is_active=data.get("is_active") if "is_active" in data else None,
            )
        except BundleServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        recipe = self.recipes().get(pk=recipe.pk)
        stock, costs = self.context_for([recipe])
        return Response(self.row(recipe, stock=stock, costs=costs, with_cost=self.cost_allowed()))

    @extend_schema(responses={204: None})
    def delete(self, request, pk):
        recipe = self.get_recipe(pk)
        try:
            BundleService.delete(recipe, actor=request.user)
        except BundleServiceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(status=status.HTTP_204_NO_CONTENT)


def _validated(request):
    serializer = BundleWriteSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


__all__ = ["BundleDetailView", "BundleListCreateView", "stock_of"]
