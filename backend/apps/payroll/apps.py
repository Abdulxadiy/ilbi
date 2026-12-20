from django.apps import AppConfig


class PayrollConfig(AppConfig):
    """Staff pay: pay terms, the monthly payroll sheet and each person's pay ledger."""

    default_auto_field = "django.db.models.BigAutoField"
    name = "apps.payroll"
    verbose_name = "Xodimlar oyligi"
