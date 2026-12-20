from django.db import models

from .event_clock import EventDateTimeField


class BaseModel(models.Model):
    tenant = models.ForeignKey('tenants.Tenant', on_delete=models.CASCADE)
    created_at = EventDateTimeField(auto_now_add=True)
    updated_at = EventDateTimeField(auto_now=True)

    class Meta:
        abstract = True

    def save(self, *args, **kwargs):
        # Django writes auto_now fields only when they are listed, so a partial
        # save used to leave the row looking unchanged since its last full save.
        update_fields = kwargs.get("update_fields")
        if update_fields:
            kwargs["update_fields"] = {*update_fields, "updated_at"}
        super().save(*args, **kwargs)


class WorkspaceReminder(BaseModel):
    title = models.CharField(max_length=200)
    due_at = models.DateTimeField()
    created_by = models.ForeignKey('accounts.User', on_delete=models.CASCADE, related_name='created_workspace_reminders')
    assigned_to = models.ForeignKey('accounts.User', on_delete=models.CASCADE, related_name='workspace_reminders')
    completed_at = models.DateTimeField(null=True, blank=True)
    due_notified_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['due_at', 'pk']
        indexes = [
            models.Index(fields=['tenant', 'assigned_to', 'completed_at', 'due_at'], name='workspace_reminder_due_idx'),
            models.Index(fields=['due_at', 'id'], condition=models.Q(completed_at__isnull=True, due_notified_at__isnull=True), name='workspace_due_notice_idx'),
        ]


class AuditAction(models.TextChoices):
    CATALOG_CREATE = "catalog_create", "Katalogga qo‘shildi"
    CATALOG_UPDATE = "catalog_update", "Katalog tahrirlandi"
    CATALOG_ARCHIVE = "catalog_archive", "Katalog arxivlandi"
    CATALOG_RESTORE = "catalog_restore", "Katalog tiklandi"
    CATALOG_DELETE = "catalog_delete", "Katalogdan o‘chirildi"
    ACCOUNT_IDENTITY_UPDATE = "account_identity_update", "Login va Telegram yangilandi"
    SUPPORT_TELEGRAM_SETTINGS = "support_telegram_settings", "Yordam bildirishnomalari sozlandi"
    PLATFORM_ALERT_SETTINGS = "platform_alert_settings", "Platforma xabarlari sozlandi"
    SESSION_END = "session_end", "Kirishlar yopildi"
    DOCUMENT_UPDATE = "document_update", "Hujjat tahrirlandi"
    STOCK_NORM_UPDATE = "stock_norm_update", "Minimal qoldiq o‘zgartirildi"
    STOCK_PLANNING_SETTINGS = "stock_planning_settings", "Buyurtma sozlamalari o‘zgartirildi"
    PROMOTION_CHANGE = "promotion_change", "Aksiya o‘zgartirildi"
    BONUS_RULE_CHANGE = "bonus_rule_change", "Bonus qoidasi o‘zgartirildi"
    BONUS_CORRECTION = "bonus_correction", "Mijoz bonusi qo‘lda tuzatildi"
    BUNDLE_RECIPE_CHANGE = "bundle_recipe_change", "To‘plam tarkibi o‘zgartirildi"
    CATALOG_IMPORT = "catalog_import", "Catalog import"
    COUNTERPARTY_IMPORT = "counterparty_import", "Mijozlar fayldan yuklandi"
    COUNTERPARTY_ARCHIVE = "counterparty_archive", "Mijoz arxivlandi"
    COUNTERPARTY_RESTORE = "counterparty_restore", "Mijoz arxivdan qaytarildi"
    COUNTERPARTY_DELETE = "counterparty_delete", "Mijoz butunlay o‘chirildi"
    BARCODE_GENERATE = "barcode_generate", "Barcode generated"
    PRICE_CHANGE = "price_change", "Price Change"
    EMPLOYEE_HIRE = "employee_hire", "Employee Hire"
    EMPLOYEE_FIRE = "employee_fire", "Employee Fire"
    EMPLOYEE_UPDATE = "employee_update", "Employee Update"
    EMPLOYEE_BLOCK = "employee_block", "Employee Block"
    EMPLOYEE_UNBLOCK = "employee_unblock", "Employee Unblock"
    EMPLOYEE_ARCHIVE = "employee_archive", "Employee Archive"
    EMPLOYEE_RESTORE = "employee_restore", "Employee Restore"
    EMPLOYEE_INVITE = "employee_invite", "Employee Invite"
    OWNER_TRANSFER = "owner_transfer", "Owner Transfer"
    TENANT_CREATE = "tenant_create", "Tenant Create"
    TENANT_UPDATE = "tenant_update", "Tenant Update"
    VOID_SALE = "void_sale", "Void Sale"
    STOCK_ADJUSTMENT = "stock_adjustment", "Stock Adjustment"
    CASH_DISCREPANCY = "cash_discrepancy", "Cash Discrepancy"
    LOGIN_ATTEMPT = "login_attempt", "Login Attempt"
    PASSWORD_RESET = "password_reset", "Password Reset"
    RECEIPT_TOKEN_ROTATE = "receipt_token_rotate", "Receipt Token Rotate"
    SELLER_PROFILE_SUBMIT = "seller_profile_submit", "Seller Profile Submit"
    SELLER_PROFILE_REVIEW = "seller_profile_review", "Seller Profile Review"
    SELLER_PROFILE_BINDING = "seller_profile_binding", "Seller Profile Binding"
    TENANT_TRANSFER_DISPATCH = "tenant_transfer_dispatch", "Tenant Transfer Dispatch"
    TENANT_TRANSFER_RECEIVE = "tenant_transfer_receive", "Tenant Transfer Receive"
    TENANT_TRANSFER_DISCREPANCY = "tenant_transfer_discrepancy", "Tenant Transfer Discrepancy"
    TENANT_TRANSFER_RETURN = "tenant_transfer_return", "Tenant Transfer Return"
    B2B_RETURN_PENDING = "b2b_return_pending", "B2B Return Pending"
    B2B_RETURN_RECEIVE = "b2b_return_receive", "B2B Return Receive"
    B2B_RETURN_DISCREPANCY_CLOSE = "b2b_return_discrepancy_close", "B2B Return Discrepancy Close"
    WAREHOUSE_DOCUMENT_COMPLETE = "warehouse_document_complete", "Ombor hujjati yakunlandi"
    WAREHOUSE_DOCUMENT_CANCEL = "warehouse_document_cancel", "Ombor hujjati bekor qilindi"
    SUPPLIER_CHANGE = "supplier_change", "Ta’minotchi kartasi o‘zgartirildi"
    SUPPLIER_PAYMENT = "supplier_payment", "Ta’minotchi bilan hisob-kitob"
    SUPPLIER_BALANCE_CORRECTION = "supplier_balance_correction", "Ta’minotchi balansi tuzatildi"
    DEBT_LIMIT_CHANGE = "debt_limit_change", "Mijoz qarz limiti o‘zgartirildi"
    DEBT_LIMIT_OVERRIDE = "debt_limit_override", "Qarz limitidan oshirib nasiya berildi"
    CART_CLEARED = "cart_cleared", "To‘lovsiz savat tozalandi"
    DEPUTY_APPOINT = "deputy_appoint", "O‘rinbosar tayinlandi"
    DEPUTY_REVOKE = "deputy_revoke", "O‘rinbosarlik tugatildi"
    TENANT_DELETE = "tenant_delete", "Do‘kon butunlay o‘chirildi"
    USER_DELETE = "user_delete", "Hisob butunlay o‘chirildi"
    LEGACY_SALE_IMPORT = "legacy_sale_import", "Eski savdolar yuklandi"
    PAY_TERM_CHANGE = "pay_term_change", "Oylik sharti o‘zgartirildi"
    PAYROLL_ENTRY = "payroll_entry", "Bonus yoki jarima yozildi"
    PAYROLL_PAYMENT = "payroll_payment", "Xodimga oylik yoki avans berildi"
    PAYROLL_CORRECTION = "payroll_correction", "Xodim oylik balansi tuzatildi"
    PAYROLL_DAYS = "payroll_days", "Ishlagan kunlar o‘zgartirildi"
    PAYROLL_CLOSE = "payroll_close", "Oylik varaqasi yopildi"
    PAYROLL_REOPEN = "payroll_reopen", "Oylik varaqasi qayta ochildi"


class ImmutableAuditLogQuerySet(models.QuerySet):
    def bulk_create(self, objs, *args, **kwargs):
        if kwargs.get('update_conflicts') or len(args) > 2 and args[2]:
            from django.core.exceptions import ValidationError
            raise ValidationError('AuditLog entries are immutable and cannot be updated.')
        rows = list(objs)
        for row in rows:
            row.stamp_on_behalf()
            row.redact_credentials()
        return super().bulk_create(rows, *args, **kwargs)

    def delete(self):
        from django.core.exceptions import ValidationError
        raise ValidationError("AuditLog entries cannot be deleted.")

    def update(self, **kwargs):
        # Allow Django CASCADE/SET_NULL collector to set foreign keys to NULL on delete
        allowed_null_keys = {'tenant', 'actor'}
        if set(kwargs.keys()).issubset(allowed_null_keys) and all(v is None for v in kwargs.values()):
            return super().update(**kwargs)
        from django.core.exceptions import ValidationError
        raise ValidationError("AuditLog entries cannot be updated.")


class AuditLog(models.Model):
    tenant = models.ForeignKey(
        'tenants.Tenant',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='audit_logs',
        db_index=True,
    )
    actor = models.ForeignKey(
        'accounts.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='audit_logs',
    )
    action = models.CharField(
        max_length=50,
        choices=AuditAction.choices,
        db_index=True,
    )
    target_model = models.CharField(max_length=100, blank=True)
    target_id = models.CharField(max_length=64, blank=True)
    changes = models.JSONField(default=dict, blank=True)
    description = models.TextField(blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    objects = ImmutableAuditLogQuerySet.as_manager()

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['tenant', 'action', '-created_at']),
        ]

    def redact_credentials(self):
        from .audit_privacy import safe_audit_data, safe_audit_text
        self.changes = safe_audit_data(self.changes)
        self.description = safe_audit_text(self.description)
        self.user_agent = safe_audit_text(self.user_agent)

    def stamp_on_behalf(self):
        """A deputy acts in the owner's name: keep that proof with the row itself."""
        if self.actor_id is None or self.tenant_id is None or not isinstance(self.changes, dict):
            return
        if "nomidan" in self.changes:
            return
        from apps.accounts.services.deputy_service import on_behalf_record

        record = on_behalf_record(self.actor, self.tenant_id)
        if record:
            self.changes = {**self.changes, "nomidan": record}

    def save(self, *args, **kwargs):
        if self.pk:
            from django.core.exceptions import ValidationError
            raise ValidationError("AuditLog entries are immutable and cannot be updated.")
        self.stamp_on_behalf()
        self.redact_credentials()
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        from django.core.exceptions import ValidationError
        raise ValidationError("AuditLog entries are append-only and cannot be deleted.")

    def __str__(self):
        return f"[{self.created_at}] {self.action} by {self.actor_id or 'System'} (Tenant: {self.tenant_id})"
