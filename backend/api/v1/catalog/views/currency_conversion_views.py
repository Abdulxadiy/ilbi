"""Moving a category's goods to the other currency at a rate (owner or deputy, live server only).

GET  /api/v1/catalog/currency-conversion/{category}/?currency=UZS&rate=12050 → what would change
POST /api/v1/catalog/currency-conversion/{category}/ {currency, rate, expected_variants, reason}
"""

from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response

from api.permissions import IsOwnerOrDeputy
from apps.catalog.models import Category
from apps.catalog.services.currency_conversion import CurrencyConversionError, CurrencyConversionService

from ._base import CatalogAPIView


class CurrencyConversionQuerySerializer(serializers.Serializer):
    currency = serializers.ChoiceField(choices=["UZS", "USD"])
    rate = serializers.CharField(max_length=20, help_text="1 USD = rate UZS.")


class CurrencyConversionSerializer(CurrencyConversionQuerySerializer):
    expected_variants = serializers.IntegerField(min_value=0, help_text="The count the preview showed.")
    reason = serializers.CharField(required=False, allow_blank=True, max_length=255)


class CategoryCurrencyConversionView(CatalogAPIView):
    permission_classes = [IsOwnerOrDeputy]
    http_method_names = ["get", "post", "options"]

    @extend_schema(parameters=[CurrencyConversionQuerySerializer], responses={200: OpenApiTypes.OBJECT})
    def get(self, request, pk):
        category = get_object_or_404(Category, pk=pk, tenant=self.tenant, is_active=True)
        query = CurrencyConversionQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        try:
            preview = CurrencyConversionService.preview(category=category, **query.validated_data)
        except CurrencyConversionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(preview)

    @extend_schema(request=CurrencyConversionSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request, pk):
        category = get_object_or_404(Category, pk=pk, tenant=self.tenant, is_active=True)
        serializer = CurrencyConversionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            result = CurrencyConversionService.convert(
                category=category, actor=request.user, request=request, **serializer.validated_data
            )
        except CurrencyConversionError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(result)
