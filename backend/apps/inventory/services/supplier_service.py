import re

from django.db import IntegrityError, transaction
from django.db.models.functions import Lower

from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.inventory.models import StockBatch, StockMovement, Supplier

PHONE_RE = re.compile(r"^\+?[0-9 ()\-]{7,32}$")
TAX_ID_RE = re.compile(r"^(\d{9}|\d{14})$")
EDITABLE_FIELDS = (
    "name",
    "phone_number",
    "director_phone",
    "accountant_phone",
    "tax_id",
    "legal_name",
    "legal_address",
    "note",
)
LIMITS = {
    "name": 255,
    "phone_number": 32,
    "director_phone": 32,
    "accountant_phone": 32,
    "tax_id": 14,
    "legal_name": 255,
    "legal_address": 500,
    "note": 2000,
}


class SupplierServiceError(Exception):
    def __init__(self, errors):
        self.errors = errors if isinstance(errors, dict) else {"detail": str(errors)}
        super().__init__(str(self.errors))


def clean_supplier_fields(data):
    """Trim the editable fields and validate their shape. Returns (clean, errors)."""
    clean, errors = {}, {}
    for field in EDITABLE_FIELDS:
        if field not in data:
            continue
        value = " ".join(str(data[field] or "").split()) if field != "note" else str(data[field] or "").strip()
        if len(value) > LIMITS[field]:
            errors[field] = f"{LIMITS[field]} belgidan oshmasin."
            continue
        if field in ("phone_number", "director_phone", "accountant_phone") and value and not PHONE_RE.match(value):
            errors[field] = "Telefon raqami faqat raqam, +, bo‘sh joy, qavs va chiziqchadan iborat bo‘lsin."
            continue
        if field == "tax_id" and value and not TAX_ID_RE.match(value):
            errors[field] = "STIR 9 xonali yoki JSHSHIR 14 xonali raqam bo‘lishi kerak."
            continue
        clean[field] = value
    if "name" in data and not clean.get("name") and "name" not in errors:
        errors["name"] = "Ta’minotchi nomini kiriting."
    return clean, errors


class SupplierService:
    @staticmethod
    def _name_taken(tenant, name, exclude_pk=None):
        rows = Supplier.objects.filter(tenant=tenant).annotate(lower_name=Lower("name")).filter(lower_name=name.lower())
        if exclude_pk:
            rows = rows.exclude(pk=exclude_pk)
        return rows.exists()

    @staticmethod
    def _audit(actor, supplier, operation, changes):
        AuditService.log(
            action=AuditAction.SUPPLIER_CHANGE,
            actor=actor,
            tenant=supplier.tenant,
            target_model="Supplier",
            target_id=str(supplier.pk),
            changes={"operation": operation, **changes},
            description=f"Ta’minotchi: {supplier.name} ({operation})",
        )

    @classmethod
    def create(cls, *, tenant, actor, data):
        clean, errors = clean_supplier_fields({"name": "", **data})
        if errors:
            raise SupplierServiceError(errors)
        if cls._name_taken(tenant, clean["name"]):
            raise SupplierServiceError({"name": "Bu nomli ta’minotchi ro‘yxatda bor."})
        try:
            with transaction.atomic():
                supplier = Supplier.objects.create(tenant=tenant, created_by=actor, **clean)
                cls._audit(actor, supplier, "create", {"fields": clean})
        except IntegrityError:
            raise SupplierServiceError({"name": "Bu nomli ta’minotchi ro‘yxatda bor."}) from None
        return supplier

    @classmethod
    def update(cls, supplier, *, actor, data):
        clean, errors = clean_supplier_fields(data)
        if errors:
            raise SupplierServiceError(errors)
        if "name" in clean and cls._name_taken(supplier.tenant, clean["name"], exclude_pk=supplier.pk):
            raise SupplierServiceError({"name": "Bu nomli ta’minotchi ro‘yxatda bor."})
        changes = {
            field: {"old": getattr(supplier, field), "new": value}
            for field, value in clean.items()
            if getattr(supplier, field) != value
        }
        if not changes:
            return supplier
        try:
            with transaction.atomic():
                for field, change in changes.items():
                    setattr(supplier, field, change["new"])
                supplier.save(update_fields=[*changes.keys()])
                cls._audit(actor, supplier, "update", {"fields": changes})
        except IntegrityError:
            raise SupplierServiceError({"name": "Bu nomli ta’minotchi ro‘yxatda bor."}) from None
        return supplier

    @classmethod
    def set_active(cls, supplier, *, actor, active):
        if supplier.is_active == active:
            return supplier
        with transaction.atomic():
            supplier.is_active = active
            supplier.save(update_fields=["is_active"])
            cls._audit(actor, supplier, "restore" if active else "archive", {})
        return supplier

    @staticmethod
    def history_names(tenant):
        """Supplier names typed into earlier intakes that have no card yet."""
        known = {name.lower() for name in Supplier.objects.filter(tenant=tenant).values_list("name", flat=True)}
        found = {}
        for model in (StockBatch, StockMovement):
            for raw in (
                model.objects.filter(tenant=tenant).exclude(supplier="").values_list("supplier", flat=True).distinct()
            ):
                name = " ".join((raw or "").split())[:255]
                if name and name.lower() not in known and name.lower() not in found:
                    found[name.lower()] = name
        return sorted(found.values(), key=str.lower)

    @classmethod
    def import_history(cls, *, tenant, actor):
        created = []
        for name in cls.history_names(tenant):
            try:
                with transaction.atomic():
                    supplier = Supplier.objects.create(tenant=tenant, created_by=actor, name=name)
                    created.append(supplier)
            except IntegrityError:
                continue
        if created:
            AuditService.log(
                action=AuditAction.SUPPLIER_CHANGE,
                actor=actor,
                tenant=tenant,
                target_model="Supplier",
                target_id="",
                changes={"operation": "import_history", "names": [s.name for s in created]},
                description=f"Kirim tarixidan {len(created)} ta ta’minotchi kartasi yaratildi",
            )
        return created
