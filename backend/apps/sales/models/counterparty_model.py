from decimal import Decimal
from django.db import models
from apps.core.models import BaseModel

# A customer deleted for good while sales or debt payments still point at them keeps a
# nameless row (sales and payments are PROTECT, and a cash shift's past totals must not
# change). The row is marked by this phone prefix, like deleted user accounts
# ("ochirilgan-<id>"): it frees the real number, and no list ever shows such a row.
# A flag column is not an option: Counterparty is copied to the offline desktop app and
# its column list is part of the sync schema signature (see CounterpartyDebtLimit).
ERASED_PHONE_PREFIX = "ochirilgan-"
ERASED_NAME = "O‘chirilgan mijoz"


class Counterparty(BaseModel):
    name = models.CharField(max_length=150)
    # Both numbers are optional: the till saves a customer by name alone. "" means none.
    phone_number = models.CharField(max_length=20, blank=True, default='', db_index=True)
    phone_number_2 = models.CharField(max_length=20, blank=True, default='')
    target_tenant = models.ForeignKey(
        'tenants.Tenant',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='as_counterparty_in_shops',
    )
    debt_balance_uzs = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal('0.00')
    )
    debt_balance_usd = models.DecimalField(
        max_digits=14, decimal_places=2, default=Decimal('0.00')
    )
    last_notified_debt_step_uzs = models.IntegerField(default=0)
    last_notified_debt_step_usd = models.IntegerField(default=0)
    debt_due_date = models.DateField(null=True, blank=True, db_index=True)
    last_notified_debt_due_date = models.DateField(null=True, blank=True)
    note = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['tenant', 'phone_number'],
                condition=~models.Q(phone_number=''),
                name='unique_counterparty_phone_per_tenant',
            )
        ]
        verbose_name_plural = 'counterparties'

    @property
    def phones(self) -> str:
        """Every number on the card, for a message or a file; "" without one."""
        return ", ".join(phone for phone in (self.phone_number, self.phone_number_2) if phone)

    def __str__(self):
        return f"{self.name} ({self.phones})" if self.phones else self.name
