"""Switching a shop off and on again, and remembering who switched it off.

A paused shop is closed for everybody (``TenantContextMixin._ensure_tenant_active``).
Its owner may lift a pause they set themselves. A pause set by the platform,
and one whose author is not on record, stays until the platform lifts it.
Every change is written to the audit log.
"""

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.accounts.models import Employee
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.tenants.models import Tenant, TenantPause

NOT_YOUR_PAUSE = (
    "Bu do‘kon platforma tomonidan to‘xtatilgan. Qayta yoqish uchun qo‘llab-quvvatlash xizmatiga murojaat qiling."
)
NO_AUTHORITY = "Bu do‘konni boshqarish huquqingiz yo‘q."


def _side(user):
    return "platform" if user.role == "platform_admin" else "owner"


def _log(tenant, actor, request, *, old, new, description, **extra):
    AuditService.log(
        action=AuditAction.TENANT_UPDATE,
        actor=actor,
        tenant=tenant,
        target_model="Tenant",
        target_id=str(tenant.pk),
        changes={"is_active": {"old": old, "new": new}, "by": _side(actor), **extra},
        description=description,
        request=request,
    )


def is_owner_of(user, tenant):
    """The shop's current owner, still holding the owner's seat in it."""
    return (
        user.role == "owner"
        and tenant.owner_id == user.id
        and Employee.objects.filter(user=user, tenant=tenant, is_owner=True, is_active=True).exists()
    )


def owner_may_resume(user, tenant, record):
    return record is not None and not record.by_platform and record.paused_by_id == user.id and is_owner_of(user, tenant)


@transaction.atomic
def pause(tenant_id, *, actor, request=None):
    """Close the shop. The caller has already been authorised for this shop."""
    tenant = Tenant.objects.select_for_update().get(pk=tenant_id)
    record = TenantPause.objects.filter(tenant=tenant).first()
    by_platform = actor.role == "platform_admin"
    if tenant.is_active:
        tenant.is_active = False
        tenant.save(update_fields=["is_active"])
        TenantPause.objects.update_or_create(
            tenant=tenant,
            defaults={"paused_by": actor, "by_platform": by_platform, "paused_at": timezone.now()},
        )
        _log(tenant, actor, request, old=True, new=False, description=f"Tenant paused: {tenant.pk}")
    elif by_platform and record is not None and not record.by_platform:
        # The owner's own pause becomes a platform hold, which the owner cannot lift.
        record.paused_by = actor
        record.by_platform = True
        record.save(update_fields=["paused_by", "by_platform"])
        _log(
            tenant, actor, request, old=False, new=False,
            description=f"Tenant pause taken over by the platform: {tenant.pk}", hold={"old": "owner", "new": "platform"},
        )
    return tenant


@transaction.atomic
def resume(tenant_id, *, actor, request=None):
    """Open the shop again, if this caller is allowed to lift its pause."""
    tenant = Tenant.objects.select_for_update().get(pk=tenant_id)
    record = TenantPause.objects.filter(tenant=tenant).first()
    if actor.role != "platform_admin":
        if not is_owner_of(actor, tenant):
            raise PermissionDenied(NO_AUTHORITY)
        if not tenant.is_active and not owner_may_resume(actor, tenant, record):
            raise PermissionDenied(NOT_YOUR_PAUSE)
    if not tenant.is_active:
        tenant.is_active = True
        tenant.save(update_fields=["is_active"])
        _log(tenant, actor, request, old=False, new=True, description=f"Tenant resumed: {tenant.pk}")
    if record is not None:
        record.delete()
    return tenant


def paused_for_owner(user):
    """The owner's own shops that are switched off, with who may switch each back on."""
    tenants = (
        Tenant.objects.filter(
            owner=user,
            is_active=False,
            pk__in=Employee.objects.filter(user=user, is_owner=True, is_active=True).values("tenant_id"),
        )
        .select_related("pause")
        .order_by("name", "id")
    )
    rows = []
    for tenant in tenants:
        record = getattr(tenant, "pause", None)
        rows.append({
            "id": tenant.id,
            "name": tenant.name,
            "public_code": tenant.public_code,
            "address": tenant.address,
            "paused_at": record.paused_at if record else None,
            "can_resume": bool(record and not record.by_platform and record.paused_by_id == user.id),
        })
    return rows
