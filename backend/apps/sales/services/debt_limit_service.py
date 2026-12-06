"""Customer credit limits (F-30): set them, read them, and check a credit sale against one."""

from decimal import Decimal

from django.db import transaction

from apps.accounts.services.permission_service import PermissionService
from apps.core.formatting import format_money
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.sales.models import Counterparty, CounterpartyDebtLimit

LIMIT_PERMISSION = "sales.manage_debt_limit"
MAX_LIMIT = Decimal("999999999999.99")
CENT = Decimal("0.01")


class DebtLimitError(Exception):
    """A credit sale that would take the customer past their limit.

    ``data`` is what the till shows: the limit, the debt now, the sale and what is left.
    """

    def __init__(self, message, data):
        super().__init__(message)
        self.data = data


def limit_of(counterparty) -> CounterpartyDebtLimit | None:
    try:
        return counterparty.debt_limit
    except CounterpartyDebtLimit.DoesNotExist:
        return None


def money(value) -> str:
    return str(Decimal(value).quantize(CENT))


def limit_state(counterparty, limit=None) -> dict:
    """The figures a card or the till shows; ``limit_uzs`` is None when there is no limit."""
    row = limit if limit is not None else limit_of(counterparty)
    balance = counterparty.debt_balance_uzs
    if row is None:
        return {"limit_uzs": None, "debt_uzs": money(balance), "available_uzs": None}
    return {
        "limit_uzs": money(row.limit_uzs),
        "debt_uzs": money(balance),
        "available_uzs": money(max(row.limit_uzs - balance, Decimal("0"))),
    }


def may_override(user, tenant, employee=None) -> bool:
    return PermissionService.has_permission(user, LIMIT_PERMISSION, tenant=tenant, employee=employee)


class DebtLimitService:
    @staticmethod
    @transaction.atomic
    def set_limit(counterparty, limit_uzs, *, actor) -> CounterpartyDebtLimit | None:
        """Set (a Decimal) or remove (None) the customer's limit. Returns the row, or None."""
        counterparty = Counterparty.objects.select_for_update().get(pk=counterparty.pk)
        before = limit_of(counterparty)
        old = money(before.limit_uzs) if before else None
        if limit_uzs is None:
            if before is None:
                return None
            before.delete()
            row, new = None, None
        else:
            limit_uzs = Decimal(limit_uzs).quantize(CENT)
            row, _ = CounterpartyDebtLimit.objects.update_or_create(
                counterparty=counterparty,
                defaults={"tenant_id": counterparty.tenant_id, "limit_uzs": limit_uzs, "updated_by": actor},
            )
            new = money(row.limit_uzs)
            if new == old:
                return row
        AuditService.log(
            action=AuditAction.DEBT_LIMIT_CHANGE,
            actor=actor,
            tenant=counterparty.tenant,
            target_model="Counterparty",
            target_id=str(counterparty.pk),
            changes={"counterparty": counterparty.name, "limit_uzs": {"old": old, "new": new}},
            description=(
                f"{counterparty.name}: qarz limiti "
                f"{format_money(old, 'UZS') if old else 'yo‘q'} → {format_money(new, 'UZS') if new else 'yo‘q'}"
            ),
        )
        return row

    @staticmethod
    def check_sale(counterparty, amount, *, user, tenant, allow_over_limit=False):
        """Refuse a UZS credit sale past the limit unless an allowed user confirms it.

        ``counterparty`` must be locked by the caller and hold the balance before this sale.
        Returns True when the sale goes past the limit with confirmation (it is then logged).
        """
        row = limit_of(counterparty)
        if row is None:
            return False
        after = counterparty.debt_balance_uzs + amount
        if after <= row.limit_uzs:
            return False
        allowed = may_override(user, tenant)
        state = limit_state(counterparty, row)
        data = {**state, "sale_uzs": money(amount), "debt_after_uzs": money(after), "can_override": allowed}
        if not (allow_over_limit and allowed):
            left = Decimal(state["available_uzs"])
            message = (
                f"{counterparty.name} uchun nasiya limiti {format_money(row.limit_uzs, 'UZS')}. "
                f"Hozirgi qarz {format_money(counterparty.debt_balance_uzs, 'UZS')}, "
                f"bu savdo bilan {format_money(after, 'UZS')} bo‘ladi"
                + (f" (yana {format_money(left, 'UZS')} nasiya berish mumkin)." if left > 0 else ".")
            )
            if allowed:
                message += " Limitdan oshirib berish uchun tasdiqlang."
            else:
                message += " Limitdan oshirish uchun qarz limitiga ruxsati bor xodim tasdiqlashi kerak."
            raise DebtLimitError(message, data)
        AuditService.log(
            action=AuditAction.DEBT_LIMIT_OVERRIDE,
            actor=user,
            tenant=tenant,
            target_model="Counterparty",
            target_id=str(counterparty.pk),
            changes={"counterparty": counterparty.name, **data},
            description=(
                f"{counterparty.name}: limit {format_money(row.limit_uzs, 'UZS')}, "
                f"nasiyadan keyin qarz {format_money(after, 'UZS')}"
            ),
        )
        return True
