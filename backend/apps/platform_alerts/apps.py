from django.apps import AppConfig


class PlatformAlertsConfig(AppConfig):
    """Telegram messages meant for the platform administrator only."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.platform_alerts"
    verbose_name = "Platforma xabarlari"

    def ready(self):
        from . import signals

        signals.connect()
