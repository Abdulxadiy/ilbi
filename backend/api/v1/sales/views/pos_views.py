"""Till settings (where sale and debt messages go, F-03 discount limit, bonus cap).

They live only in the cloud (not in the desktop replica), so the desktop register
forwards ``sales/pos-settings/`` live; see LIVE_ONLY_PREFIXES.
"""

from drf_spectacular.utils import extend_schema
from rest_framework.response import Response

from apps.accounts.services import deputy_service
from api.permissions import HasEmployeePermission
from api.v1.sales.serializers import PosSettingsOutputSerializer, PosSettingsSerializer
from apps.accounts.services.permission_service import PermissionService
from apps.sales import bonus
from apps.sales.discounts import PERMISSION as DISCOUNT_PERMISSION
from apps.sales.services.sale_service import USD_SALE_PERMISSION
from apps.sales.promotions import running_rules
from apps.sales.services.pos_settings_service import PosSettingsService, pos_settings
from apps.tg_bot.recipients import shops_sharing_group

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
        can_manage = PermissionService.has_permission(request.user, SETTINGS_PERMISSION, tenant=self.tenant)
        return {
            "sale_message_target": row.sale_message_target,
            "debt_message_target": row.debt_message_target,
            "notify_on_sale": self.tenant.notify_on_sale,
            "notify_on_debt": self.tenant.notify_on_debt,
            # Other shops' names only for those who manage this shop's settings.
            "telegram_group_shared_with": shops_sharing_group(self.tenant) if can_manage else [],
            "cart_alert_target": "none",
            "max_discount_percent": row.max_discount_percent,
            "can_manage": can_manage,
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
        row = PosSettingsService.update_settings(self.tenant, actor=request.user, **serializer.validated_data)
        return Response(PosSettingsOutputSerializer(self.payload(request, row)).data)
