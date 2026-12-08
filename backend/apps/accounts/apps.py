from django.apps import AppConfig


class AccountsConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'apps.accounts'

    def ready(self):
        from django.core.signals import request_finished, request_started
        from django.db.models.signals import post_delete, post_save

        from apps.accounts.models import DeputyTerm
        from apps.accounts.services import deputy_service

        # "<owner> nomidan <deputy>" labels load a shop's deputy terms once per request.
        request_started.connect(deputy_service.start_cache, dispatch_uid="deputy_cache_start")
        request_finished.connect(deputy_service.stop_cache, dispatch_uid="deputy_cache_stop")
        post_save.connect(deputy_service.forget_cache, sender=DeputyTerm, dispatch_uid="deputy_cache_save")
        post_delete.connect(deputy_service.forget_cache, sender=DeputyTerm, dispatch_uid="deputy_cache_delete")
