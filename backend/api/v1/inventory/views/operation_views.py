from rest_framework.response import Response

from api.permissions import HasEmployeePermission
from api.v1.inventory.idempotency import OPERATIONS, PROTOCOL
from apps.catalog.models import Category
from apps.tenants.models import Tenant
from ._base import InventoryAPIView
from drf_spectacular.utils import extend_schema, OpenApiTypes


class InventoryOperationsCapabilitiesView(InventoryAPIView):
    permission_classes = [HasEmployeePermission]
    required_permission = 'inventory.view_stock'

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return Response({'protocol': PROTOCOL, 'operations': OPERATIONS})


class InventoryTransferOptionsView(InventoryAPIView):
    """Minimal mapping choices for permitted transfer workflows, never prices."""
    permission_classes = [HasEmployeePermission]
    required_permission = 'inventory.transfer_stock'

    @extend_schema(responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        def categories(tenant):
            return list(Category.objects.filter(tenant=tenant, is_active=True).order_by('name', 'pk').values('id', 'name', 'currency'))

        # The owner's other active shops (v2.1.9): no seller profile is needed between them,
        # only two different seller profiles keep two shops apart. Only goods travel: the
        # receiving shop chooses their category when it receives them (2026-12-17), so a
        # target's own categories are no longer sent.
        targets = []
        own = self.tenant.seller_profile_id
        for tenant in Tenant.objects.filter(owner=self.tenant.owner, is_active=True).exclude(pk=self.tenant.pk).order_by('name', 'pk'):
            if own and tenant.seller_profile_id and tenant.seller_profile_id != own:
                continue
            targets.append({'id': tenant.pk, 'name': tenant.name, 'categories': []})
        return Response({'categories': categories(self.tenant), 'targets': targets})
