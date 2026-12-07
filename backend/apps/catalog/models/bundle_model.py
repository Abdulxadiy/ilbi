"""Bundles (F-12): what a set is made of, so a shop can assemble it and take it apart again.

A bundle is an ordinary product with a recipe: "1 Yangi yil to‘plami = 2 Choy + 1 Shakar + 1 Quti".
Assembling it is a warehouse document (``WarehouseDocument.KIND_ASSEMBLE``): the components leave
stock and the bundle's own stock arrives, carrying the value of what went into it, so the shop's
inventory is worth the same before and after. Taking one apart is the opposite document.

The recipe is kept beside ProductVariant, not on it: the variant's columns are part of the desktop
sync schema signature that installed desktop apps compare. Recipes are cloud records, read and
written through live-only endpoints (``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``); only
the stock movements the documents create are replicated, exactly as for the other document kinds.

``revision`` rises on every change to a recipe. An assembly draft stores the revision it was built
from (``WarehouseDocumentLine.bundle_revision``), and completing it is refused when the recipe has
changed since, so a document never consumes something the person who wrote it did not see.
"""

from django.conf import settings
from django.db import models

from apps.core.models import BaseModel


class BundleRecipe(BaseModel):
    """What one unit of a bundle product is made of."""

    product_variant = models.OneToOneField(
        "catalog.ProductVariant", on_delete=models.CASCADE, related_name="bundle_recipe"
    )
    is_active = models.BooleanField(default=True)
    note = models.CharField(max_length=255, blank=True)
    # Rises on every change, so a draft can be told that its recipe is out of date.
    revision = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-created_at", "-pk"]
        indexes = [models.Index(fields=["tenant", "is_active"], name="bundle_recipe_active_idx")]
        constraints = [models.CheckConstraint(condition=models.Q(revision__gte=1), name="bundle_recipe_revision_positive")]

    def __str__(self):
        return f"{self.product_variant} to‘plami"


class BundleRecipeLine(models.Model):
    """One component of a bundle: how much of it one bundle takes."""

    recipe = models.ForeignKey(BundleRecipe, on_delete=models.CASCADE, related_name="lines")
    position = models.PositiveIntegerField()
    product_variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(max_digits=14, decimal_places=3)

    class Meta:
        ordering = ["position", "pk"]
        constraints = [
            models.CheckConstraint(condition=models.Q(quantity__gt=0), name="bundle_recipe_line_quantity_positive"),
            models.UniqueConstraint(fields=["recipe", "product_variant"], name="bundle_recipe_line_one_per_variant"),
        ]

    def __str__(self):
        return f"{self.product_variant} × {self.quantity}"
