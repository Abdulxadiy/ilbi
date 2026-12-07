"""Till promotions (F-11), applied by the register on its own.

Two kinds:

* ``gift``: buy ``buy_quantity`` of one product, get ``gift_quantity`` of another (or the
  same) product free, as many times as the receipt allows (``times_per_receipt`` caps it).
* ``percent``: ``percent`` off chosen products (all, a category with its subcategories,
  or a list) while the promotion runs, optionally only on receipts from ``min_total``.

A promotion runs from ``starts_on`` to ``ends_on`` (both days included, either may be
empty) while ``is_active`` is on. The rows live on the server only: the desktop register
gets the running and coming ones in ``pos_policy`` with each snapshot, and a receipt keeps
what it got in its own JSON (see apps.sales.promotions), so editing or deleting a
promotion never changes a sale.
"""

from django.conf import settings
from django.db import models

from apps.core.models import BaseModel


class Promotion(BaseModel):
    KIND_GIFT = "gift"
    KIND_PERCENT = "percent"
    KIND_CHOICES = [(KIND_GIFT, "N + M sovg‘a"), (KIND_PERCENT, "Foizli chegirma")]

    SCOPE_ALL = "all"
    SCOPE_CATEGORY = "category"
    SCOPE_PRODUCTS = "products"
    SCOPE_CHOICES = [(SCOPE_ALL, "Hamma tovarlar"), (SCOPE_CATEGORY, "Kategoriya"), (SCOPE_PRODUCTS, "Tanlangan tovarlar")]

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES)
    is_active = models.BooleanField(default=True)
    starts_on = models.DateField(null=True, blank=True)
    ends_on = models.DateField(null=True, blank=True)

    # gift
    buy_variant = models.ForeignKey(
        "catalog.ProductVariant", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    buy_quantity = models.PositiveIntegerField(null=True, blank=True)
    gift_variant = models.ForeignKey(
        "catalog.ProductVariant", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    gift_quantity = models.PositiveIntegerField(null=True, blank=True)
    times_per_receipt = models.PositiveIntegerField(null=True, blank=True)

    # percent
    percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    scope = models.CharField(max_length=10, choices=SCOPE_CHOICES, default=SCOPE_ALL)
    category = models.ForeignKey("catalog.Category", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    variants = models.ManyToManyField("catalog.ProductVariant", blank=True, related_name="+")
    min_total = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-is_active", "-pk"]
        indexes = [models.Index(fields=["tenant", "is_active"], name="promotion_tenant_active_idx")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(starts_on__isnull=True) | models.Q(ends_on__isnull=True)
                | models.Q(ends_on__gte=models.F("starts_on")),
                name="promotion_period_in_order",
            ),
            models.CheckConstraint(
                condition=models.Q(percent__isnull=True) | (models.Q(percent__gt=0) & models.Q(percent__lt=100)),
                name="promotion_percent_below_hundred",
            ),
        ]

    def __str__(self):
        return self.name
