"""Price history (F-13): every change of a product's three sale prices, who made it and why.

Kept beside ProductVariant, not on it: the variant's columns are part of the desktop sync
schema signature that installed desktop apps compare. Rows are written by the live server
only. A desktop writes none: its catalog edits are captured for replay, and the server refuses
captured rows of models it does not replicate. The server writes the row when it replays the
edit, dated with the edit's own time (``BaseModel.created_at`` follows the replay's event
clock). The history is read through live-only endpoints
(``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``).
"""

from django.conf import settings
from django.db import models

from apps.core.models import BaseModel


class PriceChange(BaseModel):
    SOURCE_CREATE = "create"
    SOURCE_EDIT = "edit"
    SOURCE_REVALUATION = "revaluation"
    SOURCE_INTAKE = "intake"
    SOURCE_IMPORT = "import"
    SOURCE_CHOICES = [
        (SOURCE_CREATE, "Yangi tovar"),
        (SOURCE_EDIT, "Tahrir"),
        (SOURCE_REVALUATION, "Qayta baholash"),
        (SOURCE_INTAKE, "Kirim"),
        (SOURCE_IMPORT, "Fayldan yuklash"),
    ]

    product_variant = models.ForeignKey(
        "catalog.ProductVariant", on_delete=models.CASCADE, related_name="price_changes"
    )
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    source = models.CharField(max_length=20, choices=SOURCE_CHOICES)
    # One revaluation, intake document or file import saves all of its rows under one id.
    batch = models.UUIDField(null=True, blank=True)
    # Where the price came from, for example the intake document's number ("KR-00012").
    reference = models.CharField(max_length=40, blank=True)
    note = models.CharField(max_length=255, blank=True)
    # The prices before (empty for a new product) and after the change.
    old_partner = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    old_min = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    old_recommended = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    new_partner = models.DecimalField(max_digits=12, decimal_places=2)
    new_min = models.DecimalField(max_digits=12, decimal_places=2)
    new_recommended = models.DecimalField(max_digits=12, decimal_places=2)
    # What the shop last paid for one unit when the price changed, for the markup.
    cost_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [
            models.Index(fields=["tenant", "created_at"], name="price_change_tenant_idx"),
            models.Index(fields=["product_variant", "created_at"], name="price_change_variant_idx"),
            models.Index(fields=["batch"], name="price_change_batch_idx"),
        ]

    def __str__(self):
        return f"{self.product_variant_id}: {self.old_recommended} -> {self.new_recommended} ({self.source})"
