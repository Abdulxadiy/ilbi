"""Supplier balances, statements, payments and corrections (F-05)."""

from decimal import Decimal

from rest_framework import serializers

from apps.accounts.services.deputy_service import acting_name
from apps.inventory.models import SupplierLedgerEntry, WarehouseDocument

from .serializers import InventoryIdempotencyInputSerializer

AMOUNT_ERRORS = {
    "required": "Summani kiriting.",
    "null": "Summani kiriting.",
    "invalid": "Summani raqam bilan kiriting.",
    "max_digits": "Summa juda katta.",
    "max_whole_digits": "Summa juda katta.",
    "max_decimal_places": "Summada ko‘pi bilan 2 ta kasr raqam bo‘lsin.",
    "max_string_length": "Summa juda katta.",
    "min_value": "Summa musbat bo‘lsin.",
}
CURRENCY_ERRORS = {"required": "Valyutani tanlang.", "invalid_choice": "Valyuta UZS yoki USD bo‘lsin."}
DATE_ERRORS = {"invalid": "Sanani YYYY-MM-DD ko‘rinishida kiriting."}
DIRECTION_CHOICES = [
    ("payment", "Ta’minotchiga to‘lov"),
    ("refund", "Ta’minotchi pul qaytardi"),
]
CORRECTION_CHOICES = [
    (SupplierLedgerEntry.KIND_OPENING, "Boshlang‘ich qoldiq"),
    (SupplierLedgerEntry.KIND_CORRECTION, "Tuzatish"),
]


def _user_name(user, obj=None, when=None):
    """The person's name; a deputy's action reads "<owner> nomidan <deputy>"."""
    if user is None:
        return ""
    tenant_id = getattr(obj, "tenant_id", None)
    if tenant_id is None:
        return user.get_full_name() or user.username
    return acting_name(user, tenant_id, getattr(obj, when, None) if when else None, fallback="")


class SupplierLedgerEntrySerializer(serializers.ModelSerializer):
    """One row of a supplier's ledger. ``amount`` is signed: positive raises what the
    shop owes, negative lowers it. ``balance_after`` is set only inside a statement."""

    kind_label = serializers.CharField(source="get_kind_display", read_only=True)
    method_label = serializers.CharField(source="get_method_display", read_only=True)
    document_number = serializers.SerializerMethodField()
    document_kind = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    balance_after = serializers.SerializerMethodField()

    class Meta:
        model = SupplierLedgerEntry
        fields = [
            "id",
            "supplier",
            "kind",
            "kind_label",
            "currency",
            "amount",
            "method",
            "method_label",
            "document",
            "document_number",
            "document_kind",
            "cash_expense",
            "cash_income",
            "note",
            "created_by_name",
            "occurred_at",
            "created_at",
            "balance_after",
        ]
        read_only_fields = fields

    def get_document_number(self, obj) -> str:
        return obj.document.display_number if obj.document_id else ""

    def get_document_kind(self, obj) -> str:
        return obj.document.kind if obj.document_id else ""

    def get_created_by_name(self, obj) -> str:
        return _user_name(obj.created_by, obj, "created_at")

    def get_balance_after(self, obj) -> str | None:
        value = getattr(obj, "balance_after", None)
        return None if value is None else str(Decimal(value).quantize(Decimal("0.01")))


class SupplierPaymentInputSerializer(InventoryIdempotencyInputSerializer):
    direction = serializers.ChoiceField(
        choices=DIRECTION_CHOICES,
        default="payment",
        error_messages={"invalid_choice": "Amal turini tanlang."},
    )
    amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), error_messages=AMOUNT_ERRORS
    )
    currency = serializers.ChoiceField(choices=SupplierLedgerEntry.CURRENCY_CHOICES, error_messages=CURRENCY_ERRORS)
    method = serializers.ChoiceField(
        choices=SupplierLedgerEntry.METHOD_CHOICES,
        error_messages={"required": "To‘lov usulini tanlang.", "invalid_choice": "To‘lov usulini tanlang."},
    )
    document_id = serializers.PrimaryKeyRelatedField(
        queryset=WarehouseDocument.objects.none(),
        source="document",
        required=False,
        allow_null=True,
        error_messages={"does_not_exist": "Hujjat topilmadi.", "incorrect_type": "Hujjat topilmadi."},
    )
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        tenant = self.context.get("tenant")
        if tenant is not None:
            # Another shop's document reads as missing, never as "not yours".
            self.fields["document_id"].queryset = WarehouseDocument.objects.filter(tenant=tenant)


class SupplierCorrectionInputSerializer(InventoryIdempotencyInputSerializer):
    kind = serializers.ChoiceField(
        choices=CORRECTION_CHOICES,
        error_messages={"required": "Turini tanlang.", "invalid_choice": "Turini tanlang."},
    )
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, error_messages=AMOUNT_ERRORS)
    currency = serializers.ChoiceField(choices=SupplierLedgerEntry.CURRENCY_CHOICES, error_messages=CURRENCY_ERRORS)
    note = serializers.CharField(
        max_length=2000,
        error_messages={"required": "Sababini yozing.", "blank": "Sababini yozing."},
    )
    occurred_on = serializers.DateField(required=False, allow_null=True, error_messages=DATE_ERRORS)
