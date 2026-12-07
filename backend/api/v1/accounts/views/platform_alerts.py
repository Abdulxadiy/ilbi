"""The administrator's "Platforma xabarlari" settings: which platform messages, and where."""

from django.db import transaction
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from api.permissions import IsPlatformAdmin
from apps.accounts.services.platform_accounts import log_platform_action
from apps.core.models import AuditAction
from apps.platform_alerts import backups
from apps.platform_alerts.kinds import BACKUPS, KINDS
from apps.platform_alerts.models import PlatformAlertSettings
from apps.platform_alerts.recipients import chats_for, settings_for
from apps.platform_alerts.tasks import send_platform_alert_test_task
from apps.tg_bot.identity import current_bot_id, is_group_chat_id, is_private_chat_id
from apps.tg_bot.models import TelegramContact

FIELDS = ["target", "group_chat_id", *KINDS.keys(), "daily_summary_time"]
# Added in v1.16.0: a page opened before the update does not send it, and the saved value stays.
OPTIONAL = {BACKUPS}


class PlatformAlertSettingsInput(serializers.ModelSerializer):
    daily_summary_time = serializers.TimeField(format="%H:%M", input_formats=["%H:%M", "%H:%M:%S"])

    class Meta:
        model = PlatformAlertSettings
        fields = FIELDS
        extra_kwargs = {name: {"required": name not in OPTIONAL} for name in FIELDS}

    def validate_group_chat_id(self, value):
        value = (value or "").strip()
        if value and not is_group_chat_id(value):
            raise serializers.ValidationError("Guruhning manfiy raqamli chat ID sini kiriting.")
        return value

    def validate(self, data):
        if data.get("target") in ("group", "both") and not data.get("group_chat_id"):
            raise serializers.ValidationError({"group_chat_id": "Guruh chat ID sini kiriting."})
        return data


def personal_linked(user) -> bool:
    contact = TelegramContact.objects.filter(phone_number=user.phone_number, bot_id=current_bot_id()).first()
    return bool(contact and is_private_chat_id(contact.chat_id))


class PlatformAlertSettingsView(APIView):
    """GET/PUT /api/v1/platform/alerts/settings/ -- the signed-in administrator's own choices."""

    permission_classes = [IsPlatformAdmin]

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request):
        row = settings_for(request.user)
        return Response(
            {
                **PlatformAlertSettingsInput(row).data,
                "saved": row.pk is not None,
                "kinds": [{"key": key, "label": label} for key, label in KINDS.items()],
                "personal_linked": personal_linked(request.user),
                "bot_configured": bool(current_bot_id()),
                "backup": backups.status_for_api(),
            }
        )

    @extend_schema(request=PlatformAlertSettingsInput, responses=OpenApiTypes.OBJECT)
    def put(self, request):
        serializer = PlatformAlertSettingsInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            row, _ = PlatformAlertSettings.objects.update_or_create(
                admin=request.user, defaults=serializer.validated_data
            )
            changes = {**serializer.validated_data}
            changes["daily_summary_time"] = changes["daily_summary_time"].strftime("%H:%M")
            log_platform_action(
                actor=request.user,
                action=AuditAction.PLATFORM_ALERT_SETTINGS,
                target_model="PlatformAlertSettings",
                target_id=str(row.pk),
                changes={"operation": "platform_alert_settings", **changes},
                request=request,
                description="Platforma xabarlari sozlandi",
            )
        return self.get(request)


class PlatformAlertTestView(APIView):
    """POST /api/v1/platform/alerts/test/ -- one test message to the saved destinations."""

    permission_classes = [IsPlatformAdmin]

    @extend_schema(request=None, responses=OpenApiTypes.OBJECT)
    def post(self, request):
        bot_id = current_bot_id()
        if not bot_id:
            return Response({"detail": "Telegram bot serverda sozlanmagan."}, status=400)
        row = settings_for(request.user)
        if not chats_for(request.user, row, bot_id=bot_id):
            return Response(
                {"detail": "Xabar boradigan chat yo‘q. Shaxsiy Telegramni ulang yoki guruh ID sini saqlang."},
                status=400,
            )
        try:
            send_platform_alert_test_task.delay(request.user.pk)
        except Exception:
            return Response({"detail": "Sinovni navbatga qo‘yib bo‘lmadi. Qayta urinib ko‘ring."}, status=503)
        return Response({"detail": "Sinov xabari yuborish navbatiga qo‘yildi."}, status=202)
