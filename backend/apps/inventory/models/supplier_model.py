from django.db import models
from django.db.models.functions import Lower

from apps.core.models import BaseModel


class Supplier(BaseModel):
    """A supplier card in the shop's own directory.

    Older stock rows keep the supplier as plain text (``StockBatch.supplier``,
    ``StockMovement.supplier``). A document that names a card still writes the
    card's name into those fields, so every existing filter and report keeps
    working. The card is a cloud record: it is not part of the desktop replica.
    """

    name = models.CharField(max_length=255)
    phone_number = models.CharField(max_length=32, blank=True)
    director_phone = models.CharField(max_length=32, blank=True)
    accountant_phone = models.CharField(max_length=32, blank=True)
    tax_id = models.CharField(max_length=14, blank=True)
    legal_name = models.CharField(max_length=255, blank=True)
    legal_address = models.CharField(max_length=500, blank=True)
    note = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="created_suppliers"
    )

    class Meta:
        ordering = ["name", "pk"]
        constraints = [
            models.UniqueConstraint("tenant", Lower("name"), name="supplier_name_unique_per_tenant"),
        ]
        indexes = [models.Index(fields=["tenant", "is_active", "name"], name="supplier_active_name_idx")]

    def __str__(self):
        return self.name
