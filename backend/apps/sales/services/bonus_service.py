"""The shop's bonus tiers, and corrections to a customer's points (F-10).

Every change goes to the audit log. A tier is never deleted once a receipt has earned by
it: stopping it (``is_active`` off) leaves the receipts and the ledger readable, and a
receipt keeps what it earned either way (apps.sales.bonus).
"""

from decimal import Decimal

from django.db import transaction

from apps.core.models import AuditAction
from apps.core.formatting import format_money
from apps.core.services.audit_service import AuditService
from apps.sales import bonus
from apps.sales.models import BonusEntry, BonusRule
from apps.sales.taxes import CENT

FIELDS = ("name", "percent", "min_total", "max_total", "is_active")
LABELS = {
    "name": "nomi", "percent": "foiz", "min_total": "eng kam chek summasi",
    "max_total": "eng katta chek summasi", "is_active": "holati",
}
MAX_TOTAL = Decimal("10000000000.00")


class BonusServiceError(Exception):
    pass


def _value(value):
    return str(value) if isinstance(value, Decimal) else value


class BonusService:
    @staticmethod
    def _clean(data: dict) -> dict:
        name = (data.get("name") or "").strip()
        if not name:
            raise BonusServiceError("Bonus qoidasining nomini yozing.")
        if len(name) > 120:
            raise BonusServiceError("Qoida nomi 120 belgidan oshmasin.")
        percent = data.get("percent")
        if percent is None or not Decimal("0") < Decimal(str(percent)) <= Decimal("100"):
            raise BonusServiceError("Bonus foizi 0 dan katta va 100 dan oshmasin.")
        low, high = data.get("min_total"), data.get("max_total")
        for value, what in ((low, "Eng kam chek summasi"), (high, "Eng katta chek summasi")):
            if value is not None and not Decimal("0") < Decimal(str(value)) <= MAX_TOTAL:
                raise BonusServiceError(f"{what} 0 dan katta bo‘lsin yoki bo‘sh qoldiring.")
        if low is not None and high is not None and Decimal(str(high)) < Decimal(str(low)):
            raise BonusServiceError("Eng katta chek summasi eng kam summadan kichik bo‘lmasin.")
        return {
            "name": name,
            "percent": Decimal(str(percent)).quantize(CENT),
            "min_total": Decimal(str(low)).quantize(CENT) if low is not None else None,
            "max_total": Decimal(str(high)).quantize(CENT) if high is not None else None,
            "is_active": bool(data.get("is_active", True)),
        }

    @staticmethod
    def _check_count(tenant, rule):
        if not rule.is_active:
            return
        running = BonusRule.objects.filter(tenant=tenant, is_active=True).exclude(pk=rule.pk).count()
        if running >= bonus.MAX_RULES:
            raise BonusServiceError(
                f"Bir vaqtda ko‘pi bilan {bonus.MAX_RULES} ta bonus qoidasi yoqilgan bo‘ladi: eskilarini to‘xtating."
            )

    @staticmethod
    def _audit(rule, actor, changes, description):
        AuditService.log(
            action=AuditAction.BONUS_RULE_CHANGE, actor=actor, tenant=rule.tenant, target_model="BonusRule",
            target_id=str(rule.pk), changes=changes, description=description,
        )

    @classmethod
    @transaction.atomic
    def create(cls, tenant, *, actor, data: dict) -> BonusRule:
        clean = cls._clean(data)
        rule = BonusRule(tenant=tenant, created_by=actor, updated_by=actor, **clean)
        cls._check_count(tenant, rule)
        rule.save()
        cls._audit(
            rule, actor, {field: {"old": None, "new": _value(clean[field])} for field in FIELDS},
            f"Bonus qoidasi yaratildi: «{rule.name}» — {bonus.describe(rule)}",
        )
        return rule

    @classmethod
    @transaction.atomic
    def update(cls, rule: BonusRule, *, actor, data: dict) -> BonusRule:
        rule = BonusRule.objects.select_for_update().get(pk=rule.pk)
        current = {field: getattr(rule, field) for field in FIELDS}
        clean = cls._clean({**current, **data})
        changes = {
            field: {"old": _value(current[field]), "new": _value(clean[field])}
            for field in FIELDS if _value(current[field]) != _value(clean[field])
        }
        if not changes:
            return rule
        for field, value in clean.items():
            setattr(rule, field, value)
        rule.updated_by = actor
        cls._check_count(rule.tenant, rule)
        rule.save()
        cls._audit(
            rule, actor, changes,
            f"Bonus qoidasi o‘zgartirildi: «{rule.name}» — " + ", ".join(LABELS[field] for field in changes),
        )
        return rule

    @classmethod
    @transaction.atomic
    def delete(cls, rule: BonusRule, *, actor):
        if BonusEntry.objects.filter(rule_id=rule.pk).exists():
            raise BonusServiceError(
                "Bu qoida bo‘yicha ball yig‘ilgan: mijozlar hisobi ko‘rinib tursin uchun o‘chirilmaydi. Uni to‘xtating."
            )
        cls._audit(rule, actor, {"deleted": {"old": rule.name, "new": None}}, f"Bonus qoidasi o‘chirildi: «{rule.name}»")
        rule.delete()

    @classmethod
    @transaction.atomic
    def correct(cls, counterparty, *, actor, amount: Decimal, note: str) -> BonusEntry:
        """Add or take points by hand; the note says why, and the audit log keeps both."""
        amount = Decimal(str(amount)).quantize(CENT)
        note = (note or "").strip()
        if amount == 0:
            raise BonusServiceError("Tuzatish summasi 0 bo‘lmasin.")
        if abs(amount) > bonus.MAX_CORRECTION:
            raise BonusServiceError("Bir martalik tuzatish juda katta.")
        if not note:
            raise BonusServiceError("Tuzatish sababini yozing.")
        if len(note) > 200:
            raise BonusServiceError("Sabab 200 belgidan oshmasin.")
        before = bonus.balance_of(counterparty)
        if amount < 0 and -amount > before:
            raise BonusServiceError(
                f"Mijozning qoldig‘i {format_money(before, 'UZS')}: bundan ko‘p ball ayirib bo‘lmaydi."
            )
        entry = bonus.record(
            counterparty, kind=BonusEntry.KIND_CORRECTION, amount=abs(amount), credit=amount > 0,
            note=note, actor=actor,
        )
        if entry is None:
            raise BonusServiceError("Tuzatishni saqlash uchun internet orqali ishlang.")
        AuditService.log(
            action=AuditAction.BONUS_CORRECTION, actor=actor, tenant=counterparty.tenant,
            target_model="Counterparty", target_id=str(counterparty.pk),
            changes={"balance": {"old": str(before), "new": str(entry.balance_after)}, "note": note},
            description=(
                f"{counterparty.name} bonusi qo‘lda tuzatildi: "
                f"{'+' if amount > 0 else '−'}{format_money(abs(amount), 'UZS')} ({note})"
            ),
        )
        return entry
