import uuid
from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


TARGET_PERSONAL, TARGET_GROUP, TARGET_BOTH, TARGET_NONE = "personal", "group", "both", "none"
TARGET_CHOICES = [
    (TARGET_PERSONAL, "Faqat Shaxsiy chat"),
    (TARGET_GROUP, "Faqat Guruh yoki Kanal"),
    (TARGET_BOTH, "Ikkalasiga ham"),
    (TARGET_NONE, "Yuborilmasin"),
]


class PosSettings(models.Model):
    """Till rules of a shop that the desktop replica does not carry.

    Kept beside Tenant, not on it: Tenant's column list is part of the desktop sync
    schema signature, which installed desktop apps compare (see TenantPause). No row
    means the defaults below.
    """

    tenant = models.OneToOneField("tenants.Tenant", on_delete=models.CASCADE, primary_key=True, related_name="pos_settings")
    # F-16: where a cart emptied without payment is reported on Telegram. Off until the
    # owner turns it on; the audit log records every such cart either way.
    cart_alert_target = models.CharField(max_length=10, choices=TARGET_CHOICES, default=TARGET_NONE)
    # F-03: the most any one line may be discounted by staff with sales.give_discount
    # (the owner has no limit). The desktop register gets it with each snapshot.
    max_discount_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("10.00"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))],
    )
    # F-10: the most of a receipt the customer's bonus points may cover. The points
    # themselves are earned by the shop's tiers (sales.BonusRule); this caps spending.
    bonus_max_spend_percent = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("100.00"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))],
    )
    # F-07: label scales. A weighed item's EAN-13 is <prefix 2><PLU N><grams 10-N><check>. Blank
    # prefixes: the till does not read scale barcodes. The desktop gets both in pos_policy.
    scale_prefixes = models.CharField(max_length=40, blank=True, default="")
    scale_code_length = models.PositiveSmallIntegerField(
        default=5, validators=[MinValueValidator(4), MaxValueValidator(6)]
    )
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Kassa sozlamalari"


class AbandonedCart(models.Model):
    """A till cart that was emptied without a sale (F-16).

    The register sends it once with its own key, so a retry after a lost answer
    records and reports it only once. Product names and prices are copied as the
    cashier saw them.
    """

    REASON_CLEARED = "cleared"
    REASON_EMPTIED = "emptied"
    REASON_CHOICES = [
        (REASON_CLEARED, "Savat tozalandi"),
        (REASON_EMPTIED, "Tovarlar birma-bir olib tashlandi"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    tenant = models.ForeignKey("tenants.Tenant", on_delete=models.CASCADE, related_name="+")
    client_key = models.UUIDField()
    cashier = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    reason = models.CharField(max_length=10, choices=REASON_CHOICES)
    items = models.JSONField(default=list)
    total_uzs = models.DecimalField(max_digits=16, decimal_places=2, default=Decimal("0"))
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    alert_target = models.CharField(max_length=10, choices=TARGET_CHOICES, default=TARGET_NONE)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["tenant", "client_key"], name="abandoned_cart_once_per_key")]
        ordering = ["-created_at"]
