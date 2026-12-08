"""Product card (F-28, F-14) and label scales (F-07).

GET   /api/v1/catalog/cards/<variant_id>/   the card ("Mahsulotlarni ko‘rish")
PATCH /api/v1/catalog/cards/<variant_id>/   change it ("Mahsulotni tahrirlash")
GET   /api/v1/catalog/cards/scale/          scale settings and the weighed goods' PLU list
PATCH /api/v1/catalog/cards/scale/          change the settings ("Do‘kon sozlamalari")
GET   /api/v1/catalog/cards/scale/export/   the PLU list as Excel or CSV for the scale's own program
                                            (owner only, like every data export)

The prefix is live-only on the desktop (``LIVE_ONLY_PREFIXES``); the till reads what it needs
offline from ``pos_policy``.
"""

import csv
import io

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response

from api.permissions import HasEmployeePermission, IsOwnerOrDeputy
from api.v1.catalog.serializers import VariantCardSerializer
from apps.catalog.models import ProductVariant, VariantCard
from apps.catalog.services import card_service
from apps.catalog.services.card_service import CardError
from apps.core.spreadsheets import MONEY_FORMAT, XLSX_MIME, excel_response

from ._base import CatalogAPIView

READ, WRITE = "catalog.view_product", "catalog.change_product"
SETTINGS = "tenants.manage_settings"


class ScaleSettingsSerializer(serializers.Serializer):
    prefixes = serializers.CharField(max_length=40, required=False, allow_blank=True)
    code_length = serializers.IntegerField(min_value=4, max_value=6, required=False)


class ScaleItemSerializer(serializers.Serializer):
    variant = serializers.IntegerField()
    plu = serializers.IntegerField()
    name = serializers.CharField()
    price = serializers.DecimalField(max_digits=12, decimal_places=2)
    currency = serializers.CharField()
    sample_barcode = serializers.CharField(allow_blank=True)


class ScaleOutputSerializer(serializers.Serializer):
    prefixes = serializers.ListField(child=serializers.CharField())
    code_length = serializers.IntegerField()
    can_manage = serializers.BooleanField()
    items = ScaleItemSerializer(many=True)


def weighed(tenant):
    return (
        VariantCard.objects.filter(
            tenant=tenant, is_weighted=True, plu__isnull=False,
            product_variant__is_active=True, product_variant__product__is_active=True,
        )
        .select_related("product_variant__product__category")
        .order_by("plu")
    )


def sample_barcode(prefixes, length, plu) -> str:
    """What the scale prints for 1 kg of this PLU with the first prefix, so the owner can test."""
    if not prefixes or len(str(plu)) > length:
        return ""
    body = f"{prefixes[0]}{plu:0{length}d}{1000:0{10 - length}d}"
    return body + str(card_service.ean13_check(body))


def scale_items(tenant):
    prefixes, length = card_service.scale_settings(tenant)
    for card in weighed(tenant):
        variant = card.product_variant
        name = variant.product.name if variant.name in ("", "Standart") else f"{variant.product.name} {variant.name}"
        yield {
            "variant": variant.pk,
            "plu": card.plu,
            "name": name,
            "price": variant.price_recommended,
            "currency": variant.currency,
            "sample_barcode": sample_barcode(prefixes, length, card.plu),
        }


class VariantCardView(CatalogAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": READ, "PATCH": WRITE}

    def variant(self, pk):
        return get_object_or_404(
            ProductVariant.objects.select_related("product", "card").prefetch_related("extra_barcodes"),
            pk=pk, tenant=self.tenant,
        )

    @extend_schema(request=None, responses={200: VariantCardSerializer})
    def get(self, request, pk):
        return Response(VariantCardSerializer(card_service.card_of(self.variant(pk))).data)

    @extend_schema(request=VariantCardSerializer, responses={200: VariantCardSerializer})
    def patch(self, request, pk):
        serializer = VariantCardSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            card = card_service.save_card(self.variant(pk), serializer.validated_data, actor=request.user, request=request)
        except CardError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(VariantCardSerializer(card).data)


class ScaleView(CatalogAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": READ, "PATCH": SETTINGS}

    def payload(self, request):
        from apps.accounts.services.permission_service import PermissionService

        prefixes, length = card_service.scale_settings(self.tenant)
        return {
            "prefixes": prefixes,
            "code_length": length,
            "can_manage": PermissionService.has_permission(request.user, SETTINGS, tenant=self.tenant),
            "items": list(scale_items(self.tenant)),
        }

    @extend_schema(request=None, responses={200: ScaleOutputSerializer})
    def get(self, request):
        return Response(ScaleOutputSerializer(self.payload(request)).data)

    @extend_schema(request=ScaleSettingsSerializer, responses={200: ScaleOutputSerializer})
    def patch(self, request):
        serializer = ScaleSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            card_service.update_scale_settings(
                self.tenant, actor=request.user, prefixes=data.get("prefixes"), code_length=data.get("code_length")
            )
        except CardError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(ScaleOutputSerializer(self.payload(request)).data)


class ScaleExportView(CatalogAPIView):
    permission_classes = [IsOwnerOrDeputy, HasEmployeePermission]
    required_permission = READ
    http_method_names = ["get", "head", "options"]

    @extend_schema(
        parameters=[OpenApiParameter("turi", str, enum=["xlsx", "csv"], description="Excel (default) or CSV. Not `format`: DRF keeps that name for content negotiation.")],
        responses={(200, XLSX_MIME): OpenApiTypes.BINARY, (200, "text/csv"): OpenApiTypes.BINARY},
    )
    def get(self, request):
        items = list(scale_items(self.tenant))
        if request.query_params.get("turi") == "csv":
            # Semicolons and a BOM: what the scales' own Windows programs open without asking.
            buffer = io.StringIO()
            writer = csv.writer(buffer, delimiter=";", lineterminator="\r\n")
            writer.writerow(["PLU", "Nomi", "Narx (1 kg)", "Valyuta", "Kod"])
            for item in items:
                writer.writerow([item["plu"], item["name"], f"{item['price']:.2f}", item["currency"], item["plu"]])
            response = HttpResponse("﻿" + buffer.getvalue(), content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = 'attachment; filename="ilbi-tarozi-plu.csv"'
            return response
        prefixes, length = card_service.scale_settings(self.tenant)
        return excel_response(
            ["PLU", "Nomi", "Narx (1 kg)", "Valyuta", "1 kg uchun shtrix-kod namunasi"],
            ([item["plu"], item["name"], item["price"], item["currency"], item["sample_barcode"]] for item in items),
            "ilbi-tarozi-plu.xlsx",
            "Tarozi PLU",
            formats={"Narx (1 kg)": MONEY_FORMAT, "1 kg uchun shtrix-kod namunasi": "@"},
            widths={"Nomi": 40, "1 kg uchun shtrix-kod namunasi": 26},
            heading=True,
            report={
                "tenant": self.tenant.name,
                "heading": "Tarozi uchun PLU ro‘yxati",
                "scope": "Tarozida tortiladigan faol tovarlar",
                "details": [
                    ("Prefiks", ", ".join(prefixes) or "kiritilmagan"),
                    ("PLU uzunligi", f"{length} raqam"),
                ],
            },
        )
