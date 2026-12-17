from decimal import Decimal

from django.db import transaction

from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.sales.models import Counterparty, CounterpartyDebtLimit, DebtPayment, Sale
from apps.sales.models.counterparty_model import ERASED_NAME, ERASED_PHONE_PREFIX
from apps.tenants.models import Tenant
from .debt_reminder_service import UNSET, set_debt_due_date


OPEN_B2B_STATUSES = (
    Sale.STATUS_B2B_PENDING,
    Sale.STATUS_B2B_PARTIALLY_ACCEPTED,
    Sale.STATUS_B2B_RETURN_PENDING,
)


class CounterpartyServiceError(Exception):
    pass


def is_erased(counterparty) -> bool:
    return not counterparty.is_active and counterparty.phone_number.startswith(ERASED_PHONE_PREFIX)


def _clean_phone(phone_number: str) -> str:
    phone_number = (phone_number or "").strip()
    if not phone_number:
        raise CounterpartyServiceError("Telefon raqami kiritilishi shart.")
    if phone_number.lower().startswith(ERASED_PHONE_PREFIX):
        raise CounterpartyServiceError("Telefon raqamini to‘g‘ri kiriting.")
    return phone_number


def _check_phone_free(tenant, phone_number: str, *, exclude_pk=None):
    taken = Counterparty.objects.filter(tenant=tenant, phone_number=phone_number)
    if exclude_pk is not None:
        taken = taken.exclude(pk=exclude_pk)
    other = taken.first()
    if other is None:
        return
    if not other.is_active:
        raise CounterpartyServiceError(
            f"{phone_number} raqami arxivdagi «{other.name}» mijozga tegishli. "
            "Uni «Arxiv» bo‘limidan qaytaring."
        )
    raise CounterpartyServiceError(f"{phone_number} raqamli kontragent allaqachon mavjud.")


def _balance_open(counterparty) -> bool:
    return counterparty.debt_balance_uzs != 0 or counterparty.debt_balance_usd != 0


def _snapshot(counterparty) -> dict:
    return {"name": counterparty.name, "phone_number": counterparty.phone_number}


class CounterpartyService:
    @classmethod
    @transaction.atomic
    def create(
        cls, *, tenant, name: str, phone_number: str, note: str = '', target_tenant_code: str = '', debt_due_date=None,
        opening_debt_uzs=Decimal("0"), opening_debt_usd=Decimal("0"), recorded_by=None,
    ) -> Counterparty:
        Tenant.objects.select_for_update().get(pk=tenant.pk)
        phone_number = _clean_phone(phone_number)
        _check_phone_free(tenant, phone_number)

        target_tenant = None
        if target_tenant_code.strip():
            target_tenant = Tenant.objects.filter(public_code=target_tenant_code.strip().upper(), is_active=True).first()
            if target_tenant is None or target_tenant.pk == tenant.pk:
                raise CounterpartyServiceError("Boshqa faol do‘konning to‘g‘ri public kodini kiriting.")
        counterparty = Counterparty.objects.create(
            tenant=tenant,
            name=name.strip(),
            phone_number=phone_number,
            target_tenant=target_tenant,
            note=note.strip(),
            debt_due_date=debt_due_date,
        )
        opening = {"UZS": opening_debt_uzs or Decimal("0"), "USD": opening_debt_usd or Decimal("0")}
        if any(amount < 0 for amount in opening.values()):
            raise CounterpartyServiceError("Boshlang‘ich qarz manfiy bo‘lmaydi.")
        if any(opening.values()):
            if recorded_by is None:
                raise CounterpartyServiceError("Boshlang‘ich qarzni kim kiritgani noma’lum.")
            # Like the file import: debt brought from before (an old notebook, another
            # program). A balance correction, never a cash receipt, so no shift counts it.
            for currency, amount in opening.items():
                if not amount:
                    continue
                DebtPayment.objects.create(
                    tenant=tenant,
                    branch=tenant,
                    counterparty=counterparty,
                    amount=-amount,
                    currency=currency,
                    payment_type="none",
                    is_correction=True,
                    recorded_by=recorded_by,
                    note=f"Mijoz qo‘shilganda kiritilgan boshlang‘ich nasiya. {counterparty.note}".strip(),
                )
            counterparty.debt_balance_uzs = opening["UZS"]
            counterparty.debt_balance_usd = opening["USD"]
            counterparty.save(update_fields=["debt_balance_uzs", "debt_balance_usd"])
        return counterparty

    @classmethod
    @transaction.atomic
    def update(
        cls, counterparty: Counterparty, *, name: str = None, note: str = None, is_active: bool = None,
        debt_due_date=UNSET, phone_number: str = None, actor=None,
    ) -> Counterparty:
        counterparty = Counterparty.objects.select_for_update().get(pk=counterparty.pk)
        if is_erased(counterparty):
            raise CounterpartyServiceError("Bu mijoz butunlay o‘chirilgan.")
        if is_active is False and _balance_open(counterparty):
            raise CounterpartyServiceError("Avval mijozning qarzi yoki ortiqcha to‘lovini yakunlang.")
        was_active = counterparty.is_active
        if name is not None:
            if not name.strip():
                raise CounterpartyServiceError("Mijoz ismini kiriting.")
            counterparty.name = name.strip()
        if phone_number is not None:
            phone_number = _clean_phone(phone_number)
            if phone_number != counterparty.phone_number:
                # The same lock as create(): two saves cannot both take one free number.
                Tenant.objects.select_for_update().get(pk=counterparty.tenant_id)
                _check_phone_free(counterparty.tenant, phone_number, exclude_pk=counterparty.pk)
                counterparty.phone_number = phone_number
        if note is not None:
            counterparty.note = note.strip()
        if is_active is not None:
            counterparty.is_active = is_active
        set_debt_due_date(counterparty, debt_due_date)
        counterparty.save()
        if counterparty.is_active != was_active:
            archived = not counterparty.is_active
            AuditService.log(
                action=AuditAction.COUNTERPARTY_ARCHIVE if archived else AuditAction.COUNTERPARTY_RESTORE,
                actor=actor,
                tenant=counterparty.tenant,
                target_model="Counterparty",
                target_id=str(counterparty.pk),
                changes=_snapshot(counterparty),
                description=(
                    f"{counterparty.name} ({counterparty.phone_number}) "
                    + ("arxivlandi" if archived else "arxivdan qaytarildi")
                ),
            )
        return counterparty

    @classmethod
    @transaction.atomic
    def archive(cls, counterparty: Counterparty, *, actor=None) -> Counterparty:
        return cls.update(counterparty, is_active=False, actor=actor)

    @classmethod
    def delete_plan(cls, counterparty: Counterparty) -> dict:
        """What deleting this customer for good would do, or why it cannot be done now."""
        sales = Sale.objects.filter(counterparty=counterparty)
        sales_count = sales.count()
        payments_count = DebtPayment.objects.filter(counterparty=counterparty).count()
        blocker = ""
        if is_erased(counterparty):
            blocker = "Bu mijoz allaqachon o‘chirilgan."
        elif _balance_open(counterparty):
            blocker = "Mijozda qarz yoki ortiqcha to‘lov bor. Avval hisobni yoping, keyin o‘chiring."
        elif sales.filter(status__in=OPEN_B2B_STATUSES).exists():
            blocker = "Mijozga yuborilgan B2B faktura hali yakunlanmagan."
        return {
            "id": counterparty.pk,
            "name": counterparty.name,
            "sales_count": sales_count,
            "payments_count": payments_count,
            # "remove": the row goes away; "erase": sales and payments stay, without the name.
            "mode": "remove" if sales_count == 0 and payments_count == 0 else "erase",
            "blocker": blocker,
        }

    @classmethod
    @transaction.atomic
    def delete(cls, counterparty: Counterparty, *, actor=None) -> dict:
        """Delete the customer for good. Not reversible.

        With no sales and no debt payments the row is removed. Otherwise the money records
        stay (receipts keep the name frozen on them at the time of sale, cash shifts keep
        their totals) and the customer row loses its name, phone, note and limit and
        leaves every list for good.
        """
        counterparty = Counterparty.objects.select_for_update().get(pk=counterparty.pk)
        plan = cls.delete_plan(counterparty)
        if plan["blocker"]:
            raise CounterpartyServiceError(plan["blocker"])
        before = _snapshot(counterparty)
        tenant, pk = counterparty.tenant, counterparty.pk
        if plan["mode"] == "remove":
            counterparty.delete()
        else:
            CounterpartyDebtLimit.objects.filter(counterparty=counterparty).delete()
            counterparty.name = ERASED_NAME
            counterparty.phone_number = f"{ERASED_PHONE_PREFIX}{pk}"
            counterparty.note = ""
            counterparty.target_tenant = None
            counterparty.debt_due_date = None
            counterparty.last_notified_debt_due_date = None
            counterparty.last_notified_debt_step_uzs = 0
            counterparty.last_notified_debt_step_usd = 0
            counterparty.is_active = False
            counterparty.save()
        AuditService.log(
            action=AuditAction.COUNTERPARTY_DELETE,
            actor=actor,
            tenant=tenant,
            target_model="Counterparty",
            target_id=str(pk),
            changes={
                **before,
                "mode": plan["mode"],
                "sales_count": plan["sales_count"],
                "payments_count": plan["payments_count"],
            },
            description=(
                f"{before['name']} ({before['phone_number']}) butunlay o‘chirildi"
                + (
                    f"; {plan['sales_count']} ta chek va {plan['payments_count']} ta to‘lov nomsiz saqlandi"
                    if plan["mode"] == "erase" else ""
                )
            ),
        )
        return plan
