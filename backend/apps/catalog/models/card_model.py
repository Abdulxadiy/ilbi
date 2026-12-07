"""The extended product card (F-28, F-14, F-07): what a shop knows about a product beyond its price.

A variant may answer to several barcodes (the same goods from two suppliers, an old and a new
pack), carry the supplier's article number, a season, a marking flag, a pack ("1 quti = 12 dona")
and, for goods sold by weight, the PLU number a label scale prints into its barcode. It may also
have a price for customers who pay by bank transfer.

These rows live beside ProductVariant, not on it: the variant's columns are part of the desktop
sync schema signature that installed desktop apps compare. The till only needs two things from
here while offline, which barcode belongs to which variant and which PLU does, and the desktop
gets both in ``pos_policy`` with each snapshot (``apps.catalog.services.card_service.policy``).
"""

from django.conf import settings
from django.db import models

from apps.core.models import BaseModel


class VariantCard(BaseModel):
    SEASON_SPRING, SEASON_SUMMER, SEASON_AUTUMN, SEASON_WINTER = "bahor", "yoz", "kuz", "qish"
    SEASON_CHOICES = [
        (SEASON_SPRING, "Bahor"),
        (SEASON_SUMMER, "Yoz"),
        (SEASON_AUTUMN, "Kuz"),
        (SEASON_WINTER, "Qish"),
    ]

    product_variant = models.OneToOneField(
        "catalog.ProductVariant", on_delete=models.CASCADE, related_name="card"
    )
    # The supplier's or the maker's own number for the goods; not unique, a label for people.
    article = models.CharField(max_length=64, blank=True)
    # Blank: sold all year.
    season = models.CharField(max_length=10, choices=SEASON_CHOICES, blank=True)
    # Goods that must carry a marking code (the national marking system). A flag for people and
    # reports today; the till does not scan marking codes yet.
    is_marked = models.BooleanField(default=False)
    # Sold by weight on a label scale: the scale prints PLU and weight into an EAN-13 barcode.
    is_weighted = models.BooleanField(default=False)
    plu = models.PositiveIntegerField(null=True, blank=True)
    # F-14: the pack the goods arrive in, e.g. "quti" of 12, so an intake can be counted in packs.
    pack_name = models.CharField(max_length=30, blank=True)
    pack_size = models.DecimalField(max_digits=12, decimal_places=3, null=True, blank=True)
    # Price for a customer who pays by bank transfer; the till offers it as a price mode.
    price_transfer = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "plu"], name="variant_card_plu_per_tenant", condition=models.Q(plu__isnull=False)
            ),
            models.CheckConstraint(
                condition=models.Q(plu__isnull=True) | (models.Q(plu__gte=1) & models.Q(plu__lte=999999)),
                name="variant_card_plu_range",
            ),
            models.CheckConstraint(
                condition=models.Q(pack_size__isnull=True) | models.Q(pack_size__gt=0),
                name="variant_card_pack_size_positive",
            ),
            models.CheckConstraint(
                condition=models.Q(price_transfer__isnull=True) | models.Q(price_transfer__gte=0),
                name="variant_card_transfer_price",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "article"], name="variant_card_article_idx")]

    def __str__(self):
        return f"Karta: {self.product_variant_id}"


class VariantBarcode(BaseModel):
    """One more barcode the variant answers to, beside ``ProductVariant.barcode``."""

    product_variant = models.ForeignKey(
        "catalog.ProductVariant", on_delete=models.CASCADE, related_name="extra_barcodes"
    )
    barcode = models.CharField(max_length=64)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["tenant", "barcode"], name="variant_extra_barcode_per_tenant"),
        ]
        ordering = ["id"]

    def __str__(self):
        return self.barcode
