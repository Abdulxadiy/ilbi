from django.conf import settings
from django.db import models


class LegacySale(models.Model):
    """A receipt brought over from the shop's previous till program ("Eski savdolar").

    A read-only record of history: it never touches stock, cash, debts, bonuses or
    reports, and nothing in ILBI edits it after the import. Lines and payments are kept
    as they came (JSON), so no catalog row has to exist for them. ``source_id`` is the
    receipt's id in the old program; importing the same file again skips the receipts
    already saved.
    """

    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, related_name="legacy_sales")
    source_id = models.CharField(max_length=64)
    number = models.CharField(max_length=64, blank=True)
    sold_at = models.DateTimeField(db_index=True)
    cashier = models.CharField(max_length=150, blank=True)
    customer = models.CharField(max_length=150, blank=True)
    cashbox = models.CharField(max_length=100, blank=True)
    shift = models.CharField(max_length=64, blank=True)
    currency = models.CharField(max_length=3, default="UZS")
    total = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    discount = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    returned_amount = models.DecimalField(max_digits=16, decimal_places=2, default=0)
    # [{"name", "barcode", "unit", "quantity", "price", "discount", "total", "currency", "returned_quantity"}]
    items = models.JSONField(default=list, blank=True)
    # [{"type", "amount_in", "amount_out", "purpose"}]
    payments = models.JSONField(default=list, blank=True)
    note = models.CharField(max_length=500, blank=True)
    # Lower-cased number, people and line names/barcodes, so one box searches them all.
    search_text = models.TextField(blank=True, default="")
    imported_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    imported_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-sold_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "source_id"], name="unique_legacy_sale_source_per_tenant"),
        ]
        indexes = [models.Index(fields=["tenant", "-sold_at"], name="legacy_sale_tenant_date")]

    def __str__(self):
        return f"{self.tenant_id}: #{self.number or self.source_id}"
