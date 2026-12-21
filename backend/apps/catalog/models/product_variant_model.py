"""ProductVariant -- the actual sellable unit. Price, sku, and stock
identity all live here, never on Product. See
Architectures/ilbi-yol-xaritasi.md, 9-bosqich, for the full
field-by-field design rationale (sku vs. barcode in particular).
The owner-facing "3-level code" (category/subcategory/price) was
removed on 2026-12-21 (v2.1.19, catalog 0010)."""

from django.db import models

from apps.catalog.fiscal_metadata import validate_mxik, validate_package_code
from apps.core.models import BaseModel


class ProductVariant(BaseModel):
    UNIT_CHOICES = [
        ("dona", "Dona"),
        ("kg", "Kilogramm"),
        ("litr", "Litr"),
        ("metr", "Metr"),
    ]

    product = models.ForeignKey(
        "catalog.Product", on_delete=models.CASCADE, related_name="variants"
    )

    # Free-text differentiator, e.g. "M / Ko'k". Unique within its
    # Product, but may repeat freely across different Products.
    name = models.CharField(max_length=150)

    # Internal, machine-only identifier. Auto-incrementing per tenant
    # (ProductService._next_sku), never shown to or edited by the
    # owner. inventory/sales MUST reference variants via `sku` (or the
    # row's own pk).
    sku = models.CharField(max_length=32, editable=False)

    # Real physical barcode, optional -- many small shops don't have
    # one. Stored as NULL (never empty string) when absent, so the
    # partial unique constraint below only ever compares real values.
    barcode = models.CharField(max_length=64, null=True, blank=True)

    # Fiscal catalog identifiers are independent of our SKU and physical barcode.
    mxik = models.CharField(max_length=17, null=True, blank=True, validators=[validate_mxik])
    package_code = models.CharField(max_length=20, null=True, blank=True, validators=[validate_package_code])

    # Override for Product.image -- falls back to the parent Product's
    # image when unset (see api/v1/catalog serializers).
    image = models.ImageField(upload_to="catalog/variants/", null=True, blank=True)

    unit = models.CharField(max_length=10, choices=UNIT_CHOICES, default="dona")

    # The shop's sale prices (owner's price system, v2.2.0). The fourth price, the "asl narx"
    # (what the shop paid), lives on stock batches and needs ``catalog.view_cost_price``.
    #   price_recommended  "Sotuv narxi"  -- the till's ordinary price.
    #   price_partner      "Ulgurji 1"    -- wholesale; the till's first wholesale box.
    #   price_min          "Ulgurji 2"    -- the cheapest wholesale price, below Ulgurji 1. 0 = not
    #                      set. Seen and used only with ``catalog.view_wholesale2``: everyone else
    #                      gets "0.00" and their writes to it are ignored (apps.catalog.wholesale).
    # The column keeps its old name (it was the advisory "minimal narx" until v2.2.0) so that
    # installed phone apps, which parse it, keep working.
    price_partner = models.DecimalField(max_digits=12, decimal_places=2)
    price_min = models.DecimalField(max_digits=12, decimal_places=2)
    price_recommended = models.DecimalField(max_digits=12, decimal_places=2)

    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["tenant", "sku"], name="unique_variant_sku_per_tenant"
            ),
            models.UniqueConstraint(
                fields=["product", "name"],
                name="unique_variant_name_per_product",
            ),
            models.UniqueConstraint(
                fields=["tenant", "barcode"],
                name="unique_variant_barcode_per_tenant",
                condition=models.Q(barcode__isnull=False),
            ),
        ]

    def __str__(self):
        return f"{self.product.name} ({self.name})"

    @property
    def currency(self) -> str:
        return self.product.category.currency
