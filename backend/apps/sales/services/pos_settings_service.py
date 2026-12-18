"""A shop's till settings kept beside Tenant (see PosSettings), and where its sale and debt messages go."""

from django.db import transaction

from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.sales.models import PosSettings


def pos_settings(tenant) -> PosSettings:
    """The shop's till settings; an unsaved row with the defaults when none was saved."""
    try:
        return PosSettings.objects.get(tenant=tenant)
    except PosSettings.DoesNotExist:
        return PosSettings(tenant=tenant)


def sale_message_chats(tenant) -> list[str]:
    """Chats for this shop's new-sale message: its own group and/or the owner, never an admin."""
    from apps.tg_bot.recipients import shop_report_chats

    return shop_report_chats(tenant, pos_settings(tenant).sale_message_target)


def debt_message_chats(tenant) -> list[str]:
    """Chats for this shop's debt warning: its own group and/or the owner, never an admin."""
    from apps.tg_bot.recipients import shop_report_chats

    return shop_report_chats(tenant, pos_settings(tenant).debt_message_target)


class PosSettingsService:
    @staticmethod
    @transaction.atomic
    def update_settings(
        tenant, *, actor, sale_message_target=None, debt_message_target=None,
        max_discount_percent=None, bonus_max_spend_percent=None,
    ) -> PosSettings:
        """Change the till settings given; each change goes to the audit log."""
        row, _ = PosSettings.objects.select_for_update().get_or_create(tenant=tenant)
        changes, notes = {}, []
        if sale_message_target is not None and sale_message_target != row.sale_message_target:
            changes["sale_message_target"] = {"old": row.sale_message_target, "new": sale_message_target}
            row.sale_message_target = sale_message_target
            notes.append(f"Savdo xabari: {row.get_sale_message_target_display()}")
        if debt_message_target is not None and debt_message_target != row.debt_message_target:
            changes["debt_message_target"] = {"old": row.debt_message_target, "new": debt_message_target}
            row.debt_message_target = debt_message_target
            notes.append(f"Nasiya xabari: {row.get_debt_message_target_display()}")
        if max_discount_percent is not None and max_discount_percent != row.max_discount_percent:
            changes["max_discount_percent"] = {"old": str(row.max_discount_percent), "new": str(max_discount_percent)}
            row.max_discount_percent = max_discount_percent
            notes.append(f"Xodimlar uchun eng katta chegirma: {max_discount_percent.normalize():f}%")
        if bonus_max_spend_percent is not None and bonus_max_spend_percent != row.bonus_max_spend_percent:
            changes["bonus_max_spend_percent"] = {
                "old": str(row.bonus_max_spend_percent), "new": str(bonus_max_spend_percent),
            }
            row.bonus_max_spend_percent = bonus_max_spend_percent
            notes.append(f"Chekning bonus bilan to‘lanadigan ulushi: {bonus_max_spend_percent.normalize():f}%")
        if not changes:
            return row
        row.updated_by = actor
        row.save()
        AuditService.log(
            action=AuditAction.TENANT_UPDATE,
            actor=actor,
            tenant=tenant,
            target_model="PosSettings",
            target_id=str(tenant.pk),
            changes=changes,
            description="; ".join(notes),
        )
        return row
