from decimal import Decimal

from django.conf import settings
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models


TARGET_PERSONAL, TARGET_GROUP, TARGET_BOTH, TARGET_NONE = "personal", "group", "both", "none"
# Where a sale or debt message goes. Whether it is sent at all is the shop's
# notify_on_sale / notify_on_debt switch, so there is no "none" here.
MESSAGE_TARGET_CHOICES = [
    (TARGET_BOTH, "Guruhga va shaxsiy chatga"),
    (TARGET_GROUP, "Faqat guruh yoki kanalga"),
    (TARGET_PERSONAL, "Faqat shaxsiy chatga"),
]


class PosSettings(models.Model):
    """Till rules of a shop that the desktop replica does not carry.

    Kept beside Tenant, not on it: Tenant's column list is part of the desktop sync
    schema signature, which installed desktop apps compare (see TenantPause). No row
    means the defaults below.
    """

    tenant = models.OneToOneField("tenants.Tenant", on_delete=models.CASCADE, primary_key=True, related_name="pos_settings")
    # Each shop (branch) has its own Telegram group; a sale or debt message of this shop
    # goes there and/or to the owner's own chat, like the shop's reports.
    sale_message_target = models.CharField(max_length=10, choices=MESSAGE_TARGET_CHOICES, default=TARGET_BOTH)
    debt_message_target = models.CharField(max_length=10, choices=MESSAGE_TARGET_CHOICES, default=TARGET_BOTH)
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
