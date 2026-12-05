from django.apps import apps
from django.conf import settings
from django.db import transaction
from django.db.models import F

from .models import TenantSyncRevision


class _RevisionMoved:
    """An on_commit placeholder: the current transaction has already moved this tenant's
    revision.

    Desktops only compare the revision for equality, so one step per transaction is
    enough; a sale or an import used to spend two queries on every saved row. Django
    keeps the placeholder exactly as long as the UPDATE it stands for: it drops it on
    commit, on rollback and on rollback of the savepoint it was registered in, so a step
    that was rolled back is never mistaken for a kept one.
    """

    __slots__ = ("tenant_id",)

    def __init__(self, tenant_id):
        self.tenant_id = tenant_id

    def __call__(self):
        pass


def _moved_in_transaction(connection):
    return {entry[1].tenant_id for entry in connection.run_on_commit if isinstance(entry[1], _RevisionMoved)}


def changed(sender, instance, raw=False, action=None, **kwargs):
    if raw or getattr(settings, "DESKTOP_MODE", False) or sender._meta.apps is not apps:
        return
    if action and action not in {"post_add", "post_remove", "post_clear"}:
        return
    if sender._meta.app_label not in {
        "catalog",
        "inventory",
        "sales",
        "cashbox",
        "tenants",
        "accounts",
        "permissions",
        "core",
    }:
        return
    tenant_ids = []
    if hasattr(instance, "tenant_id") and instance.tenant_id:
        tenant_ids = [instance.tenant_id]
    elif instance._meta.label_lower == "tenants.tenant":
        tenant_ids = [instance.pk]
    elif instance._meta.label_lower == "accounts.user":
        tenant_ids = list(instance.employments.values_list("tenant_id", flat=True))
    elif instance._meta.label_lower == "tenants.sellerprofile":
        tenant_ids = list(instance.tenants.values_list("pk", flat=True))
    elif instance._meta.label_lower in {"permissions.permission", "tenants.cbuexchangerate"}:
        tenant_ids = list(TenantSyncRevision.objects.values_list("tenant_id", flat=True))
    connection = transaction.get_connection()
    moved = _moved_in_transaction(connection) if connection.in_atomic_block else set()
    for tenant_id in set(tenant_ids) - moved:
        TenantSyncRevision.objects.get_or_create(tenant_id=tenant_id)
        TenantSyncRevision.objects.filter(tenant_id=tenant_id).update(revision=F("revision") + 1)
        if connection.in_atomic_block:
            transaction.on_commit(_RevisionMoved(tenant_id))


def revision_for(tenant_id):
    return TenantSyncRevision.objects.filter(tenant_id=tenant_id).values_list("revision", flat=True).first() or 0
