from django.apps import AppConfig


class CatalogConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.catalog'

    def ready(self):
        from django.db.models.signals import pre_save

        from .models import ProductVariant
        from .services.card_service import guard_main_barcode

        pre_save.connect(guard_main_barcode, sender=ProductVariant, dispatch_uid="catalog_guard_main_barcode")
