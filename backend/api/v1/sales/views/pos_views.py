"""Till settings (F-16 cart alerts, F-03 discount limit) and carts emptied without a sale.

Both live only in the cloud (not in the desktop replica), so the desktop register
forwards ``sales/pos-settings/`` and ``sales/cart-alerts/`` live; see LIVE_ONLY_PREFIXES.
"""

from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle

from apps.accounts.services import deputy_service
from api.permissions import HasEmployeePermission
from api.v1.sales.serializers import (
    CartAlertInputSerializer,
    CartAlertOutputSerializer,
    PosSettingsOutputSerializer,
    PosSettingsSerializer,
)
from apps.accounts.services.permission_service import PermissionService
from apps.sales import bonus
from apps.sales.discounts import PERMISSION as DISCOUNT_PERMISSION
from apps.sales.services.sale_service import USD_SALE_PERMISSION
from apps.sales.promotions import running_rules
from apps.sales.services.cart_alert_service import CartAlertError, CartAlertService, pos_settings

from ._base import SalesAPIView

SETTINGS_PERMISSION = "tenants.manage_settings"


class PosSettingsView(SalesAPIView):
    """The shop's till settings that the desktop replica does not carry."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"GET": ("sales.add_sale", SETTINGS_PERMISSION), "PATCH": SETTINGS_PERMISSION}

    def payload(self, request, row):
        from apps.tg_bot.models import TelegramContact

        owner = self.tenant.owner
        is_owner = deputy_service.acts_as_owner(request.user, self.tenant, self.employee)
        return {
            "cart_alert_target": row.cart_alert_target,
            "max_discount_percent": row.max_discount_percent,
            "can_manage": PermissionService.has_permission(request.user, SETTINGS_PERMISSION, tenant=self.tenant),
            "owner_telegram_linked": bool(
                owner and owner.phone_number and TelegramContact.objects.filter(phone_number=owner.phone_number).exists()
            ),
            "telegram_group_set": bool((self.tenant.telegram_group_id or "").strip()),
            "can_give_discount": PermissionService.has_permission(request.user, DISCOUNT_PERMISSION, tenant=self.tenant),
            "discount_limit_percent": None if is_owner else row.max_discount_percent,
            # F-11: the till asks what a cart gets only while some promotion runs.
            "promotions_running": len(running_rules(self.tenant)),
            # F-10: paying with points is its own permission, apart from discounts.
            "can_use_bonus": PermissionService.has_permission(request.user, bonus.PERMISSION, tenant=self.tenant),
            # The till's USD sale has its own permission too.
            "can_sell_in_usd": PermissionService.has_permission(request.user, USD_SALE_PERMISSION, tenant=self.tenant),
            "bonus_rules_running": len(bonus.active_rules(self.tenant)),
            "bonus_max_spend_percent": row.bonus_max_spend_percent,
        }

    @extend_schema(request=None, responses={200: PosSettingsOutputSerializer})
    def get(self, request):
        return Response(PosSettingsOutputSerializer(self.payload(request, pos_settings(self.tenant))).data)

    @extend_schema(request=PosSettingsSerializer, responses={200: PosSettingsOutputSerializer})
    def patch(self, request):
        serializer = PosSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        row = CartAlertService.update_settings(self.tenant, actor=request.user, **serializer.validated_data)
        return Response(PosSettingsOutputSerializer(self.payload(request, row)).data)


class CartAlertView(SalesAPIView):
    """A cart emptied at the till without a sale: recorded once per key, reported if the shop wants."""

    permission_classes = [HasEmployeePermission]
    permission_map = {"POST": "sales.add_sale"}
    throttle_scope = "cart_alert"

    def get_throttles(self):
        return [ScopedRateThrottle()]

    @extend_schema(request=CartAlertInputSerializer, responses={201: CartAlertOutputSerializer, 200: CartAlertOutputSerializer})
    def post(self, request):
        serializer = CartAlertInputSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            cart, created = CartAlertService.record(
                tenant=self.tenant, user=request.user, reason=data["reason"], items=data["items"],
                client_key=data["client_key"],
            )
        except CartAlertError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        body = {"id": cart.pk, "created": created, "total_uzs": cart.total_uzs, "telegram": cart.alert_target}
        return Response(
            CartAlertOutputSerializer(body).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK
        )
