"""Customer credit limits (F-30).

The limit rows live only in the cloud (not in the desktop replica), so the desktop
register always forwards ``sales/debt-limits/`` live; see ``LIVE_ONLY_PREFIXES``.
"""

from django.shortcuts import get_object_or_404
from drf_spectacular.utils import extend_schema
from rest_framework.response import Response

from api.permissions import HasEmployeePermission
from api.v1.sales.serializers import DebtLimitInputSerializer, DebtLimitOutputSerializer
from apps.accounts.services.deputy_service import acting_name
from apps.sales.models import Counterparty
from apps.sales.services.debt_limit_service import DebtLimitService, limit_of, limit_state, may_override

from ._base import SalesAPIView


def limit_payload(counterparty, user, tenant):
    row = limit_of(counterparty)
    editor = row.updated_by if row else None
    return {
        "counterparty_id": counterparty.pk,
        "counterparty_name": counterparty.name,
        **limit_state(counterparty, row),
        "updated_at": row.updated_at if row else None,
        "updated_by_name": acting_name(editor, counterparty.tenant_id, row.updated_at) if editor else None,
        "can_manage": may_override(user, tenant),
    }


class CounterpartyDebtLimitView(SalesAPIView):
    """A customer's credit (nasiya) limit in UZS: no limit, 0 (no credit) or an amount.

    The till reads it to show how much credit is left; ``sales.manage_debt_limit``
    sets it and may confirm a credit sale past it.
    """

    permission_classes = [HasEmployeePermission]
    permission_map = {
        # The till reads it while choosing a customer for a credit sale.
        "GET": ("sales.manage_counterparty", "sales.record_debt_payment", "sales.add_sale", "sales.manage_debt_limit"),
        "PUT": "sales.manage_debt_limit",
        "DELETE": "sales.manage_debt_limit",
    }

    def counterparty(self, counterparty_id):
        queryset = Counterparty.objects.select_related("debt_limit__updated_by")
        return get_object_or_404(queryset, pk=counterparty_id, tenant=self.tenant)

    @extend_schema(request=None, responses={200: DebtLimitOutputSerializer})
    def get(self, request, counterparty_id):
        counterparty = self.counterparty(counterparty_id)
        return Response(DebtLimitOutputSerializer(limit_payload(counterparty, request.user, self.tenant)).data)

    @extend_schema(request=DebtLimitInputSerializer, responses={200: DebtLimitOutputSerializer})
    def put(self, request, counterparty_id):
        counterparty = self.counterparty(counterparty_id)
        serializer = DebtLimitInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        DebtLimitService.set_limit(counterparty, serializer.validated_data["limit_uzs"], actor=request.user)
        counterparty = self.counterparty(counterparty_id)
        return Response(DebtLimitOutputSerializer(limit_payload(counterparty, request.user, self.tenant)).data)

    @extend_schema(request=None, responses={200: DebtLimitOutputSerializer})
    def delete(self, request, counterparty_id):
        counterparty = self.counterparty(counterparty_id)
        DebtLimitService.set_limit(counterparty, None, actor=request.user)
        counterparty = self.counterparty(counterparty_id)
        return Response(DebtLimitOutputSerializer(limit_payload(counterparty, request.user, self.tenant)).data)
