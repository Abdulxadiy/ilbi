from django.db.models import Q
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiTypes, extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response

from api.pagination import StandardResultsSetPagination, unpaginated
from api.permissions import HasEmployeePermission
from api.v1.inventory.document_serializers import SupplierSerializer, SupplierWriteSerializer
from apps.inventory.models import Supplier
from apps.inventory.services import SupplierService, SupplierServiceError

from ._base import InventoryAPIView


def _error(exc):
    return Response(exc.errors, status=status.HTTP_400_BAD_REQUEST)


class SupplierDirectoryListCreateView(InventoryAPIView):
    """The shop's supplier cards. ``?active=all|true|false``, ``?search=``, ``?page=``."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "POST": "inventory.manage_suppliers"}

    @extend_schema(responses={200: SupplierSerializer(many=True)})
    def get(self, request):
        suppliers = Supplier.objects.filter(tenant=self.tenant).select_related("created_by")
        active = request.query_params.get("active", "true")
        if active in ("true", "false"):
            suppliers = suppliers.filter(is_active=active == "true")
        search = (request.query_params.get("search") or "").strip()
        if search:
            suppliers = suppliers.filter(
                Q(name__icontains=search)
                | Q(legal_name__icontains=search)
                | Q(tax_id__icontains=search)
                | Q(phone_number__icontains=search)
            )
        suppliers = suppliers.order_by("name", "pk")
        if request.query_params.get("page"):
            paginator = StandardResultsSetPagination()
            page = paginator.paginate_queryset(suppliers, request)
            return paginator.get_paginated_response(SupplierSerializer(page, many=True).data)
        return Response(SupplierSerializer(unpaginated(suppliers), many=True).data)

    @extend_schema(request=SupplierWriteSerializer, responses={201: SupplierSerializer})
    def post(self, request):
        serializer = SupplierWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            supplier = SupplierService.create(tenant=self.tenant, actor=request.user, data=serializer.validated_data)
        except SupplierServiceError as exc:
            return _error(exc)
        return Response(SupplierSerializer(supplier).data, status=status.HTTP_201_CREATED)


class SupplierDirectoryDetailView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "PATCH": "inventory.manage_suppliers"}

    def get_supplier(self, supplier_id):
        return get_object_or_404(Supplier.objects.select_related("created_by"), pk=supplier_id, tenant=self.tenant)

    @extend_schema(responses={200: SupplierSerializer})
    def get(self, request, supplier_id):
        return Response(SupplierSerializer(self.get_supplier(supplier_id)).data)

    @extend_schema(request=SupplierWriteSerializer, responses={200: SupplierSerializer})
    def patch(self, request, supplier_id):
        supplier = self.get_supplier(supplier_id)
        serializer = SupplierWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            supplier = SupplierService.update(supplier, actor=request.user, data=serializer.validated_data)
        except SupplierServiceError as exc:
            return _error(exc)
        return Response(SupplierSerializer(supplier).data)


class SupplierActiveSerializer(serializers.Serializer):
    is_active = serializers.BooleanField()


class SupplierDirectoryActiveView(InventoryAPIView):
    """Archive (``is_active: false``) or restore a card. Documents keep their link."""

    permission_classes = [HasEmployeePermission]
    required_permission = "inventory.manage_suppliers"

    @extend_schema(request=SupplierActiveSerializer, responses={200: SupplierSerializer})
    def post(self, request, supplier_id):
        supplier = get_object_or_404(Supplier, pk=supplier_id, tenant=self.tenant)
        serializer = SupplierActiveSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        supplier = SupplierService.set_active(
            supplier, actor=request.user, active=serializer.validated_data["is_active"]
        )
        return Response(SupplierSerializer(supplier).data)


class SupplierHistoryView(InventoryAPIView):
    """GET names typed into earlier intakes that have no card; POST creates cards for all of them."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": "inventory.view_supplier", "POST": "inventory.manage_suppliers"}

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return Response({"names": SupplierService.history_names(self.tenant)})

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        created = SupplierService.import_history(tenant=self.tenant, actor=request.user)
        return Response({"created": len(created), "suppliers": SupplierSerializer(created, many=True).data})
