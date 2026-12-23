from decimal import Decimal

from django.db import transaction

from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.desktop_sync.protocol import replayed_models, replaying
from apps.sales.models import Counterparty, CounterpartyDebtLimit, DebtPayment, Sale
from apps.sales.models.counterparty_model import ERASED_NAME, ERASED_PHONE_PREFIX
from apps.tenants.models import Tenant
from .counterparty_queries import match_by_phone, phone_key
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
    if phone_number.lower().startswith(ERASED_PHONE_PREFIX):
        raise CounterpartyServiceError("Telefon raqamini to‘g‘ri kiriting.")
    return phone_number


def _clean_phones(phone_number: str, phone_number_2: str) -> tuple[str, str]:
    """Both numbers are optional; one number alone is the main one, and it is not kept twice."""
    main, second = _clean_phone(phone_number), _clean_phone(phone_number_2)
    if not main:
        main, second = second, ""
    if second and phone_key(second) == phone_key(main):
        second = ""
    return main, second


def _check_phone_free(tenant, phone_number: str, *, exclude_pk=None):
    """One main number, one customer, however the number was spaced. A second number may
    repeat: a family or a shop often shares one."""
    if not phone_number:
        return
    customers = Counterparty.objects.filter(tenant=tenant)
    if exclude_pk is not None:
        customers = customers.exclude(pk=exclude_pk)
    other = (
        customers.filter(phone_number=phone_number).first()
        or match_by_phone(customers, phone_number).filter(is_main_phone=True).first()
    )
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
    return {
        "name": counterparty.name,
        "phone_number": counterparty.phone_number,
        **({"phone_number_2": counterparty.phone_number_2} if counterparty.phone_number_2 else {}),
    }


class CounterpartyService:
    @classmethod
    @transaction.atomic
    def create(
        cls, *, tenant, name: str, phone_number: str = '', phone_number_2: str = '', note: str = '',
        target_tenant_code: str = '', debt_due_date=None,
        opening_debt_uzs=Decimal("0"), opening_debt_usd=Decimal("0"), recorded_by=None,
    ) -> Counterparty:
        Tenant.objects.select_for_update().get(pk=tenant.pk)
        phone_number, phone_number_2 = _clean_phones(phone_number, phone_number_2)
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
            phone_number_2=phone_number_2,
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
    def save_at_sale(
        cls, *, tenant, name: str, phone_number: str = '', phone_number_2: str = '', on_credit: bool, actor,
    ) -> Counterparty:
        """The customer a cashier saves while selling (2026-12-22), or the one already in the
        base with this number.

        A known number means a known customer: the receipt goes to them and nobody is saved
        twice; one from the archive comes back, since they are buying again. Two cases need the
        cashier to choose the customer knowingly: credit, which would land on that person's
        balance, and a partner shop, whose sales are B2B transfers.

        A queued desktop sale has already happened, so the cloud never refuses it. If the till
        saved a new customer whose number another customer took meanwhile, the new card is kept
        with the number in its note.
        """
        phone_number, phone_number_2 = _clean_phones(phone_number, phone_number_2)
        note = ""
        known = match_by_phone(
            Counterparty.objects.filter(tenant=tenant).select_related("target_tenant"), phone_number,
        ).first()
        if known is not None:
            saved_at_the_till = replaying.get() and "sales.counterparty" in replayed_models.get()
            if not saved_at_the_till and not on_credit and known.target_tenant_id is None:
                return known if known.is_active else cls.update(known, is_active=True, actor=actor)
            if not replaying.get():
                raise CounterpartyServiceError(
                    f"{phone_number} raqami bazadagi «{known.name}» mijozga tegishli"
                    + (". Uni mijozlar ro‘yxatidan tanlang." if known.is_active
                       else ", u arxivda. Avval «Arxiv» bo‘limidan qaytaring.")
                )
            numbers = ", ".join(filter(None, (phone_number, phone_number_2)))
            note = f"Oflayn savdoda saqlangan. Telefon: {numbers}. Bu raqam «{known.name}» mijozda ham bor."
            phone_number = phone_number_2 = ""
        return cls.create(
            tenant=tenant, name=name, phone_number=phone_number, phone_number_2=phone_number_2, note=note,
        )

    @classmethod
    @transaction.atomic
    def update(
        cls, counterparty: Counterparty, *, name: str = None, note: str = None, is_active: bool = None,
        debt_due_date=UNSET, phone_number: str = None, phone_number_2: str = None, actor=None,
    ) -> Counterparty:
        if phone_number is not None or phone_number_2 is not None:
            # The same lock as create(): two saves cannot both take one free number. Taken
            # before the customer's row, in the order a sale and a debt payment take them.
            Tenant.objects.select_for_update().get(pk=counterparty.tenant_id)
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
        if phone_number is not None or phone_number_2 is not None:
            main, second = _clean_phones(
                counterparty.phone_number if phone_number is None else phone_number,
                counterparty.phone_number_2 if phone_number_2 is None else phone_number_2,
            )
            if main != counterparty.phone_number:
                _check_phone_free(counterparty.tenant, main, exclude_pk=counterparty.pk)
            counterparty.phone_number, counterparty.phone_number_2 = main, second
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
                    f"{counterparty} "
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
        before, label = _snapshot(counterparty), str(counterparty)
        tenant, pk = counterparty.tenant, counterparty.pk
        if plan["mode"] == "remove":
            counterparty.delete()
        else:
            CounterpartyDebtLimit.objects.filter(counterparty=counterparty).delete()
            counterparty.name = ERASED_NAME
            counterparty.phone_number = f"{ERASED_PHONE_PREFIX}{pk}"
            counterparty.phone_number_2 = ""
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
                f"{label} butunlay o‘chirildi"
                + (
                    f"; {plan['sales_count']} ta chek va {plan['payments_count']} ta to‘lov nomsiz saqlandi"
                    if plan["mode"] == "erase" else ""
                )
            ),
        )
        return plan
