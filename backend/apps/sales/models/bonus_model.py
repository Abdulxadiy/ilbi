"""Customer bonus points (F-10): earned on a receipt, spent on the next one.

Three tables, all of them on the server only:

* ``BonusRule`` — the shop's tiers. A receipt between ``min_total`` and ``max_total``
  earns ``percent`` of what was paid with money (never of the part paid with bonus).
  Several tiers may overlap; the best percent for the customer wins.
* ``BonusAccount`` — one row per customer with the balance as it stands.
* ``BonusEntry`` — the ledger: every accrual, every spend, every give-back and every
  correction, signed, with the balance after it. Nothing is ever edited or deleted, so
  a customer's card always adds up.

Why they are not columns on Counterparty
----------------------------------------
Counterparty, Sale and SaleRefund are copied to the offline desktop app (desktop_sync
LABELS) and their column lists are part of the sync schema signature, which installed
desktop apps compare. A balance on Counterparty would stop every old desktop. So the
balance lives here, a spent part is kept in ``Sale.receipt_snapshot["bonus"]``
(apps.sales.payments), and a give-back is an entry here rather than a SaleRefund row.
"""

from decimal import Decimal

from django.conf import settings
from django.db import models

from apps.core.models import BaseModel


class BonusRule(BaseModel):
    name = models.CharField(max_length=120)
    percent = models.DecimalField(max_digits=5, decimal_places=2)
    # Both ends included; empty means no bound on that side.
    min_total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    max_total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-is_active", "min_total", "pk"]
        indexes = [models.Index(fields=["tenant", "is_active"], name="bonus_rule_active_idx")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(percent__gt=0) & models.Q(percent__lte=100),
                name="bonus_rule_percent_in_range",
            ),
            models.CheckConstraint(
                condition=models.Q(min_total__isnull=True)
                | models.Q(max_total__isnull=True)
                | models.Q(max_total__gte=models.F("min_total")),
                name="bonus_rule_range_in_order",
            ),
        ]

    def __str__(self):
        return self.name


class BonusAccount(models.Model):
    """A customer's bonus balance as it stands, kept in step with the ledger."""

    counterparty = models.OneToOneField(
        "sales.Counterparty", on_delete=models.CASCADE, primary_key=True, related_name="bonus_account"
    )
    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, related_name="+")
    balance = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    earned_total = models.DecimalField(max_digits=16, decimal_places=2, default=Decimal("0.00"))
    spent_total = models.DecimalField(max_digits=16, decimal_places=2, default=Decimal("0.00"))
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [models.Index(fields=["tenant", "-balance"], name="bonus_acct_balance_idx")]
        constraints = [models.CheckConstraint(condition=models.Q(balance__gte=0), name="bonus_account_not_negative")]

    def __str__(self):
        return f"{self.counterparty_id}: {self.balance}"


class BonusEntry(BaseModel):
    KIND_ACCRUAL = "accrual"
    KIND_ACCRUAL_REVERSAL = "accrual_reversal"
    KIND_SPEND = "spend"
    KIND_SPEND_RETURN = "spend_return"
    KIND_CORRECTION = "correction"
    KIND_CHOICES = [
        (KIND_ACCRUAL, "Yig‘ildi"),
        (KIND_ACCRUAL_REVERSAL, "Qaytarish: yig‘ilgani olindi"),
        (KIND_SPEND, "Ishlatildi"),
        (KIND_SPEND_RETURN, "Qaytarish: ishlatilgani qaytarildi"),
        (KIND_CORRECTION, "Qo‘lda tuzatildi"),
    ]
    # Entries that add to the balance; the rest take from it.
    CREDIT_KINDS = (KIND_ACCRUAL, KIND_SPEND_RETURN)

    counterparty = models.ForeignKey("sales.Counterparty", on_delete=models.CASCADE, related_name="bonus_entries")
    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    # Signed: what the entry did to the balance.
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    balance_after = models.DecimalField(max_digits=14, decimal_places=2)
    sale = models.ForeignKey("sales.Sale", null=True, blank=True, on_delete=models.SET_NULL, related_name="bonus_entries")
    # The receipt number is kept as text too, so the ledger still reads after a sale is gone.
    receipt_number = models.CharField(max_length=40, blank=True)
    rule = models.ForeignKey(BonusRule, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    note = models.CharField(max_length=200, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [
            models.Index(fields=["tenant", "counterparty", "-created_at"], name="bonus_entry_cust_idx"),
            models.Index(fields=["tenant", "kind", "-created_at"], name="bonus_entry_kind_idx"),
            models.Index(fields=["sale", "kind"], name="bonus_entry_sale_idx"),
        ]
        constraints = [models.CheckConstraint(condition=~models.Q(amount=0), name="bonus_entry_amount_not_zero")]

    def __str__(self):
        return f"{self.counterparty_id} {self.kind} {self.amount}"
