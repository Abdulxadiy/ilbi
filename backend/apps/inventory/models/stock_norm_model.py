"""Stock norms (F-09): the least a shop wants on the shelf and how long a delivery takes.

Kept beside ProductVariant and Tenant, not on them: their column lists are part of the desktop
sync schema signature that installed desktop apps compare (see TenantPause). So the norms, and
the reports and lists that read them, are served by the live server only
(``apps.desktop_sync.middleware.LIVE_ONLY_PREFIXES``).
"""

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from apps.core.models import BaseModel

MAX_LEAD_DAYS = 90
MIN_HISTORY_DAYS = 7
MAX_HISTORY_DAYS = 180
MAX_COVER_DAYS = 180


class StockNorm(BaseModel):
    """One product's norm. No row, or an empty field, means the shop-wide rule."""

    product_variant = models.OneToOneField(
        "catalog.ProductVariant", on_delete=models.CASCADE, related_name="stock_norm"
    )
    # At or below this the product is short: it shows in the shortage list and the Telegram
    # report, whatever it sold. Empty: the category's minimum (``CategoryStockNorm``), else the
    # general rule of ``DeficitService``.
    min_quantity = models.DecimalField(max_digits=14, decimal_places=3, null=True, blank=True)
    # Days from ordering until the goods are on the shelf. Empty: the shop's default.
    lead_days = models.PositiveSmallIntegerField(
        null=True, blank=True, validators=[MaxValueValidator(MAX_LEAD_DAYS)]
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(min_quantity__isnull=True) | models.Q(min_quantity__gte=0),
                name="stock_norm_min_quantity_nonnegative",
            ),
            models.CheckConstraint(
                condition=models.Q(lead_days__isnull=True) | models.Q(lead_days__lte=MAX_LEAD_DAYS),
                name="stock_norm_lead_days_valid",
            ),
        ]

    def __str__(self):
        return f"{self.product_variant_id}: min {self.min_quantity}, {self.lead_days} kun"


class CategoryStockNorm(BaseModel):
    """The least a shop wants of every product in a category. No row means no such limit.

    Set on the category form. A subcategory without its own uses its parent's, and a product's own
    ``StockNorm.min_quantity`` comes before both. It only warns: sales go on until nothing is left.
    """

    category = models.OneToOneField("catalog.Category", on_delete=models.CASCADE, related_name="stock_norm")
    min_quantity = models.DecimalField(max_digits=14, decimal_places=3)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(min_quantity__gt=0), name="category_stock_norm_min_quantity_positive"
            ),
        ]

    def __str__(self):
        return f"{self.category_id}: min {self.min_quantity}"


class StockPlanningSettings(models.Model):
    """How a shop plans its orders. No row means the defaults below."""

    tenant = models.OneToOneField(
        "tenants.Tenant", on_delete=models.CASCADE, primary_key=True, related_name="stock_planning"
    )
    # The sales that set a product's daily average: the last N days, out-of-stock days left out.
    history_days = models.PositiveSmallIntegerField(
        default=30, validators=[MinValueValidator(MIN_HISTORY_DAYS), MaxValueValidator(MAX_HISTORY_DAYS)]
    )
    # Delivery time for products that do not set their own.
    lead_days = models.PositiveSmallIntegerField(default=3, validators=[MaxValueValidator(MAX_LEAD_DAYS)])
    # How many days of sales an order should cover once it has arrived.
    cover_days = models.PositiveSmallIntegerField(
        default=7, validators=[MinValueValidator(1), MaxValueValidator(MAX_COVER_DAYS)]
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Buyurtma rejalash sozlamalari"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(history_days__gte=MIN_HISTORY_DAYS, history_days__lte=MAX_HISTORY_DAYS),
                name="stock_planning_history_days_valid",
            ),
            models.CheckConstraint(condition=models.Q(lead_days__lte=MAX_LEAD_DAYS), name="stock_planning_lead_days_valid"),
            models.CheckConstraint(
                condition=models.Q(cover_days__gte=1, cover_days__lte=MAX_COVER_DAYS),
                name="stock_planning_cover_days_valid",
            ),
        ]

    def __str__(self):
        return f"{self.tenant_id}: {self.history_days}/{self.lead_days}/{self.cover_days}"
