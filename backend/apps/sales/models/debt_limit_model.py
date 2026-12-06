from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models


class CounterpartyDebtLimit(models.Model):
    """The most a customer may owe the shop in UZS before a credit sale needs approval.

    No row means no limit. A limit of 0 means no credit at all.

    Kept beside Counterparty, not on it: Counterparty's column list is part of the
    desktop sync schema signature, which installed desktop apps compare (see
    TenantPause). The desktop replica therefore has no limits; it never checks them,
    and the cloud does not check them again when the desktop's queued sales arrive.
    """

    counterparty = models.OneToOneField(
        "sales.Counterparty", on_delete=models.CASCADE, primary_key=True, related_name="debt_limit"
    )
    # Equal to counterparty.tenant; kept for tenant-scoped queries.
    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, related_name="+")
    limit_uzs = models.DecimalField(
        max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0"))]
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(limit_uzs__gte=0), name="counterparty_debt_limit_not_negative"
            ),
        ]

    def __str__(self):
        return f"{self.counterparty_id}: {self.limit_uzs} UZS"
