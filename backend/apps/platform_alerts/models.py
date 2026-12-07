import datetime

from django.conf import settings
from django.db import models

from .kinds import KINDS

TARGET_CHOICES = [
    ("personal", "Shaxsiy chat"),
    ("group", "Guruh"),
    ("both", "Shaxsiy chat va guruh"),
]


class PlatformAlertSettings(models.Model):
    """Which platform messages an administrator gets on Telegram, and where.

    An administrator without a saved row gets every kind in their private
    chat (the defaults below): the owner asked for these messages, so they
    start without any setup.
    """

    admin = models.OneToOneField(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="platform_alert_settings"
    )
    target = models.CharField(max_length=10, choices=TARGET_CHOICES, default="personal")
    group_chat_id = models.CharField(max_length=100, blank=True)
    errors = models.BooleanField(default=True)
    health = models.BooleanField(default=True)
    backups = models.BooleanField(default=True)
    releases = models.BooleanField(default=True)
    security = models.BooleanField(default=True)
    reviews = models.BooleanField(default=True)
    daily_summary = models.BooleanField(default=True)
    daily_summary_time = models.TimeField(default=datetime.time(9, 0))
    updated_at = models.DateTimeField(auto_now=True)

    def wants(self, kind: str) -> bool:
        return kind in KINDS and bool(getattr(self, kind))


class PlatformAlertState(models.Model):
    """Small facts kept between runs: the version last announced, the day of the
    last daily summary, the devices an administrator already signed in from."""

    key = models.CharField(max_length=80, primary_key=True)
    value = models.JSONField(default=dict)
    updated_at = models.DateTimeField(auto_now=True)
