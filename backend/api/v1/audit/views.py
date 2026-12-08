from datetime import datetime, time

from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from api.mixins import TenantContextMixin
from api.pagination import StandardResultsSetPagination
from api.permissions import IsOwnerDeputyOrPlatformAdmin
from api.query_params import positive_id
from api.schema import optional_pagination
from api.v1.audit.serializers import AuditLogSerializer
from apps.core.models import AuditLog


def _moment(value, field, day_edge):
    """A date or date-time filter value; a bare date means that edge of the day."""
    if not value:
        return None
    try:
        moment = parse_datetime(value)
        if moment is None:
            day = parse_date(value)
            moment = datetime.combine(day, day_edge) if day else None
    except ValueError:
        moment = None
    if moment is None:
        raise serializers.ValidationError({field: ["Sanani YYYY-MM-DD yoki ISO 8601 shaklida kiriting."]})
    return timezone.make_aware(moment) if timezone.is_naive(moment) else moment


class AuditLogListView(TenantContextMixin, APIView):
    """
    GET /api/v1/audit/logs/
    List audit logs. Accessible only to owner (scoped to their tenant)
    and platform_admin (all tenants, with optional tenant_id filter).
    Staff and unauthenticated users receive 403 Forbidden.
    """
    permission_classes = [IsOwnerDeputyOrPlatformAdmin]

    @extend_schema(request=None, responses={200: optional_pagination(AuditLogSerializer)})
    def get(self, request):
        user = request.user

        if user.role == "platform_admin":
            queryset = AuditLog.objects.select_related("actor", "tenant").all()
            tenant_id = positive_id(request.query_params.get("tenant_id"), "tenant_id")
            if tenant_id:
                queryset = queryset.filter(tenant_id=tenant_id)
        elif user.role in ("owner", "staff"):
            # The owner and the owner's deputy (the permission class let only them in).
            tenant = self.tenant
            if not tenant:
                return Response(
                    {"detail": "No tenant associated with this owner account."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            queryset = AuditLog.objects.select_related("actor", "tenant").filter(tenant=tenant)
        else:
            return Response(
                {"detail": "You do not have permission to view audit logs."},
                status=status.HTTP_403_FORBIDDEN,
            )

        # Filters
        action = request.query_params.get("action")
        if action:
            queryset = queryset.filter(action=action)

        actor_id = positive_id(request.query_params.get("actor"), "actor")
        if actor_id:
            queryset = queryset.filter(actor_id=actor_id)

        target_model = request.query_params.get("target_model")
        if target_model:
            queryset = queryset.filter(target_model__iexact=target_model)

        parsed_start = _moment(request.query_params.get("start_date"), "start_date", time.min)
        if parsed_start:
            queryset = queryset.filter(created_at__gte=parsed_start)

        parsed_end = _moment(request.query_params.get("end_date"), "end_date", time.max)
        if parsed_end:
            queryset = queryset.filter(created_at__lte=parsed_end)

        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(queryset, request, view=self)
        serializer = AuditLogSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)
