from decimal import Decimal

from rest_framework import serializers

from api.serializers import SensitiveCostSerializerMixin
from apps.accounts.services.deputy_service import acting_name
from apps.sales import payments
from apps.sales.document_identity import document_party, document_store, public_receipt_snapshot
from apps.sales.models import (
    Counterparty,
    DebtPayment,
    Notification,
    Sale,
    SaleItem,
)
from apps.sales.models.pos_settings_model import MESSAGE_TARGET_CHOICES
from apps.sales.services.counterparty_queries import (
    DUE_STATUSES,
    PHONE_KEY_LENGTH,
    PHONE_MIN_DIGITS,
    phone_digits,
)
from apps.sales.services.debt_limit_service import limit_of


class CounterpartyOutputSerializer(serializers.ModelSerializer):
    target_tenant_name = serializers.CharField(source="target_tenant.name", read_only=True)
    last_payment = serializers.SerializerMethodField()
    # Credit limit in UZS (F-30), or null for none. Always null on the desktop replica,
    # which has no limit rows; the register reads the real one from sales/debt-limits/.
    debt_limit_uzs = serializers.SerializerMethodField()

    class Meta:
        model = Counterparty
        fields = [
            "id",
            "name",
            "phone_number",
            "phone_number_2",
            "target_tenant",
            "target_tenant_name",
            "debt_balance_uzs",
            "debt_balance_usd",
            "debt_due_date",
            "note",
            "is_active",
            "created_at",
            "last_payment",
            "debt_limit_uzs",
        ]
        read_only_fields = fields

    def get_debt_limit_uzs(self, obj) -> str | None:
        row = limit_of(obj)
        return str(row.limit_uzs) if row else None

    def get_last_payment(self, obj) -> dict | None:
        prefetched = getattr(obj, "prefetched_payments", None)
        if prefetched is not None:
            payment = prefetched[0] if prefetched else None
        else:
            payment = obj.payments.select_related("recorded_by", "branch", "tenant").order_by("-paid_at").first()

        if not payment:
            return None

        branch_name = ""
        if payment.branch:
            branch_name = payment.branch.name
        elif payment.tenant:
            branch_name = payment.tenant.name

        recorded_by_name = ""
        if payment.recorded_by:
            recorded_by_name = acting_name(payment.recorded_by, payment.tenant_id, getattr(payment, "created_at", None))

        return {
            "id": payment.id,
            "amount": str(payment.amount),
            "currency": payment.currency,
            "paid_at": payment.paid_at.isoformat() if payment.paid_at else None,
            "recorded_by_name": recorded_by_name,
            "branch_id": payment.branch_id or payment.tenant_id,
            "branch_name": branch_name,
            "note": payment.note,
            "is_correction": payment.is_correction,
            "exchange_rate": str(payment.exchange_rate) if payment.exchange_rate is not None else None,
            "exchange_rate_source": payment.exchange_rate_source,
            "exchange_rate_date": payment.exchange_rate_date.isoformat() if payment.exchange_rate_date else None,
            "converted_amount_uzs": (
                str(payment.converted_amount_uzs) if payment.converted_amount_uzs is not None else None
            ),
        }


class CounterpartyDueQuerySerializer(serializers.Serializer):
    due_status = serializers.ChoiceField(choices=DUE_STATUSES, required=False, allow_blank=True)


class CounterpartyCreateSerializer(serializers.Serializer):
    debt_due_date = serializers.DateField(required=False, allow_null=True)
    target_tenant_code = serializers.CharField(max_length=12, required=False, allow_blank=True, default="")
    name = serializers.CharField(max_length=150)
    # Both numbers are optional; a second one alone becomes the main one.
    phone_number = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    phone_number_2 = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    note = serializers.CharField(required=False, allow_blank=True, default="")
    # Debt the customer already owes without a sale here (old notebook, earlier program).
    opening_debt_uzs = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False, default=Decimal("0"),
    )
    opening_debt_usd = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False, default=Decimal("0"),
    )


class CounterpartyUpdateSerializer(serializers.Serializer):
    debt_due_date = serializers.DateField(required=False, allow_null=True)
    name = serializers.CharField(max_length=150, required=False)
    phone_number = serializers.CharField(max_length=20, required=False, allow_blank=True)
    phone_number_2 = serializers.CharField(max_length=20, required=False, allow_blank=True)
    note = serializers.CharField(required=False, allow_blank=True)
    is_active = serializers.BooleanField(required=False)


class DebtPaymentOutputSerializer(serializers.ModelSerializer):
    recorded_by_name = serializers.SerializerMethodField()
    branch_id = serializers.SerializerMethodField()
    branch_name = serializers.SerializerMethodField()

    class Meta:
        model = DebtPayment
        fields = [
            "id",
            "counterparty",
            "amount",
            "currency",
            "paid_at",
            "recorded_by",
            "recorded_by_name",
            "branch",
            "branch_id",
            "branch_name",
            "is_correction",
            "payment_type",
            "note",
            "exchange_rate",
            "exchange_rate_source",
            "exchange_rate_date",
            "converted_amount_uzs",
        ]
        read_only_fields = fields

    def get_recorded_by_name(self, obj) -> str:
        if obj.recorded_by:
            return acting_name(obj.recorded_by, obj.tenant_id, getattr(obj, "created_at", None))
        return "Kassir"

    def get_branch_id(self, obj) -> int | None:
        return obj.branch_id or obj.tenant_id

    def get_branch_name(self, obj) -> str:
        if obj.branch:
            return obj.branch.name
        if obj.tenant:
            return obj.tenant.name
        return ""


class DebtPaymentCreateSerializer(serializers.Serializer):
    payment_type = serializers.ChoiceField(choices=["cash", "card"], default="cash")
    idempotency_key = serializers.CharField(max_length=64, required=False, allow_blank=False)
    expected_quote = serializers.RegexField(regex=r"^[a-f0-9]{64}$", required=False, write_only=True)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    currency = serializers.ChoiceField(choices=["UZS", "USD"])
    branch_id = serializers.IntegerField(required=False, allow_null=True)
    note = serializers.CharField(required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if "expected_quote" in attrs and not attrs.get("idempotency_key"):
            raise serializers.ValidationError(
                {"idempotency_key": "Tasdiqlangan to‘lov uchun asl qayta so‘rash kaliti kerak."}
            )
        return attrs


class DebtPaymentQuoteSerializer(serializers.Serializer):
    amount = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    currency = serializers.ChoiceField(choices=["UZS", "USD"])
    payment_type = serializers.ChoiceField(choices=["cash", "card"], default="cash")
    branch_id = serializers.IntegerField(required=False, min_value=1)


class DebtPaymentCorrectionSerializer(serializers.Serializer):
    payment_type = serializers.ChoiceField(choices=["cash", "card", "none"], default="none")
    idempotency_key = serializers.CharField(max_length=64, required=False, allow_blank=False)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)
    currency = serializers.ChoiceField(choices=["UZS", "USD"])
    branch_id = serializers.IntegerField(required=False, allow_null=True)
    note = serializers.CharField(required=True, allow_blank=False)


class DiscountInputSerializer(serializers.Serializer):
    """A discount asked for at the till (F-03): a percent, or an amount off the line or receipt."""

    kind = serializers.ChoiceField(choices=["percent", "amount"])
    value = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), max_value=Decimal("999999999999.99")
    )

    def validate(self, attrs):
        if attrs["kind"] == "percent" and attrs["value"] >= 100:
            raise serializers.ValidationError({"value": "Chegirma foizi 100 dan kichik bo‘lishi kerak."})
        return attrs


class LineDiscountSerializer(serializers.Serializer):
    """A line's discount in the money the customer pays: its own and its share of the receipt's."""

    kind = serializers.ChoiceField(choices=["percent", "amount"], allow_null=True)
    value = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    line = serializers.DecimalField(max_digits=14, decimal_places=2)
    receipt = serializers.DecimalField(max_digits=14, decimal_places=2)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)


class SaleDiscountSerializer(serializers.Serializer):
    """A receipt's discounts: the receipt-wide one as asked, and what came off in all."""

    kind = serializers.ChoiceField(choices=["percent", "amount"], allow_null=True)
    value = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    lines = serializers.DecimalField(max_digits=14, decimal_places=2)
    receipt = serializers.DecimalField(max_digits=14, decimal_places=2)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)
    total_before = serializers.DecimalField(max_digits=16, decimal_places=2)


class PromotionEffectSerializer(serializers.Serializer):
    """One promotion on a line or a receipt (F-11): ``off`` came off the price base."""

    id = serializers.IntegerField()
    name = serializers.CharField()
    kind = serializers.ChoiceField(choices=["gift", "percent"])
    off = serializers.DecimalField(max_digits=14, decimal_places=2)
    free_quantity = serializers.DecimalField(max_digits=14, decimal_places=3, allow_null=True)
    percent = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)


class LinePromotionSerializer(serializers.Serializer):
    """A line's promotions as sold: what came off its base and what the customer did not pay."""

    off = serializers.DecimalField(max_digits=14, decimal_places=2)
    amount = serializers.DecimalField(max_digits=14, decimal_places=2)
    items = PromotionEffectSerializer(many=True)


class SalePromotionSerializer(serializers.Serializer):
    """A receipt's promotions: each one's total, and what the customer did not pay in all."""

    amount = serializers.DecimalField(max_digits=14, decimal_places=2)
    items = PromotionEffectSerializer(many=True)


class SaleBonusSerializer(serializers.Serializer):
    """A receipt's bonus points (F-10): what it was paid with, and what it earned."""

    spent = serializers.DecimalField(max_digits=14, decimal_places=2)
    earned = serializers.DecimalField(max_digits=14, decimal_places=2)
    balance_after = serializers.DecimalField(max_digits=14, decimal_places=2)
    percent = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)
    rule_name = serializers.CharField(allow_blank=True)


class PromotionClaimSerializer(serializers.Serializer):
    """One row of the till's promotion quote, sent back with the sale (F-11)."""

    promotion = serializers.IntegerField(min_value=1)
    name = serializers.CharField(max_length=120, required=False, allow_blank=True)
    kind = serializers.ChoiceField(choices=["gift", "percent"])
    variant = serializers.IntegerField(min_value=1)
    off = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0.01"))
    free_quantity = serializers.DecimalField(
        max_digits=14, decimal_places=3, min_value=Decimal("0.001"), required=False, allow_null=True
    )
    percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal("0.01"), max_value=Decimal("99.99"), required=False,
        allow_null=True,
    )


class ReceiptProductSerializer(serializers.ModelSerializer):
    product_variant_name = serializers.CharField(source="receipt_product.product_variant_name", read_only=True)
    product_name = serializers.CharField(source="receipt_product.product_name", read_only=True)
    product_sku = serializers.CharField(source="receipt_product.product_sku", read_only=True)
    product_barcode = serializers.CharField(source="receipt_product.product_barcode", read_only=True, allow_null=True)
    unit = serializers.CharField(source="receipt_product.unit", read_only=True)
    mxik = serializers.CharField(source="receipt_product.mxik", read_only=True, allow_null=True)
    package_code = serializers.CharField(source="receipt_product.package_code", read_only=True, allow_null=True)


class SaleItemOutputSerializer(SensitiveCostSerializerMixin, ReceiptProductSerializer):
    receipt_product_snapshot_version = serializers.IntegerField(
        source="product_snapshot.version", read_only=True, default=None, allow_null=True
    )
    discount = LineDiscountSerializer(source="discount_snapshot", read_only=True, allow_null=True)
    promotion = LinePromotionSerializer(source="promotion_snapshot", read_only=True, allow_null=True)

    class Meta:
        model = SaleItem
        fields = [
            "id",
            "product_variant",
            "product_name",
            "product_variant_name",
            "product_sku",
            "product_barcode",
            "receipt_product_snapshot_version",
            "unit",
            "mxik", "package_code",
            "quantity",
            "unit_price",
            "cost_price",
            "original_partner_price",
            "total_price",
            "net_amount", "tax_amount", "tax_rate",
            "discount",
            "promotion",
            "status",
            "voided_quantity",
            "b2b_accepted_quantity",
            "b2b_rejected_quantity",
            "b2b_return_pending_quantity",
            "b2b_discrepancy_closed_quantity",
        ]
        read_only_fields = fields


class SaleOutputSerializer(serializers.ModelSerializer):
    tenant_name = serializers.SerializerMethodField()
    tenant_address = serializers.SerializerMethodField()
    tenant_phone = serializers.SerializerMethodField()
    sold_by_name = serializers.SerializerMethodField()
    counterparty_name = serializers.SerializerMethodField()
    counterparty_phone = serializers.SerializerMethodField()
    b2b_target_tenant_name = serializers.SerializerMethodField()
    discount = SaleDiscountSerializer(source="discount_snapshot", read_only=True, allow_null=True)
    promotion = SalePromotionSerializer(source="promotion_snapshot", read_only=True, allow_null=True)
    bonus = SaleBonusSerializer(source="bonus_snapshot", read_only=True, allow_null=True)
    # F-04: {"cash": "...", "card": "...", "debt": "..."} with the kinds the receipt used.
    payment_parts = serializers.SerializerMethodField()
    payment_type_display = serializers.SerializerMethodField()
    items = SaleItemOutputSerializer(many=True, read_only=True)

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_number",
            "public_token",
            "tenant_name",
            "tenant_address",
            "tenant_phone",
            "sold_by",
            "sold_by_name",
            "counterparty",
            "counterparty_name",
            "counterparty_phone",
            "currency",
            "is_partner_sale",
            "total_amount",
            "subtotal_amount", "tax_amount", "receipt_snapshot",
            "discount",
            "promotion",
            "bonus",
            "refunded_amount",
            "net_amount",
            "payment_type",
            "payment_type_display",
            "payment_parts",
            "status",
            "b2b_target_tenant",
            "b2b_target_tenant_name",
            "b2b_expires_at",
            "b2b_reject_reason",
            "voided_at",
            "voided_by",
            "void_reason",
            "items",
            "created_at",
        ]
        read_only_fields = fields

    def get_payment_parts(self, obj) -> dict:
        return payments.parts_text(payments.sale_parts(obj))

    def get_payment_type_display(self, obj) -> str:
        return payments.label(obj)

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["items"] = sorted(data["items"], key=lambda item: item["id"])
        return data

    def get_tenant_name(self, obj) -> str:
        return document_store(obj, "store_name", lambda: obj.tenant.name)

    def get_tenant_address(self, obj) -> str:
        return document_store(obj, "store_address", lambda: obj.tenant.address)

    def get_tenant_phone(self, obj) -> str:
        return document_store(obj, "receipt_phone", lambda: obj.tenant.receipt_phone)

    def get_sold_by_name(self, obj) -> str | None:
        return document_party(obj, "cashier_name", lambda: obj.sold_by.get_full_name() if obj.sold_by else None)

    def get_counterparty_name(self, obj) -> str | None:
        return document_party(obj, "customer_name", lambda: obj.counterparty.name if obj.counterparty else None)

    def get_counterparty_phone(self, obj) -> str | None:
        return document_party(
            obj, "customer_phone", lambda: obj.counterparty.phone_number if obj.counterparty else None
        )

    def get_b2b_target_tenant_name(self, obj) -> str | None:
        return document_party(
            obj, "recipient_store_name", lambda: obj.b2b_target_tenant.name if obj.b2b_target_tenant else None
        )


class SaleCreateItemInputSerializer(serializers.Serializer):
    product_variant_id = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, required=False, min_value=Decimal("0.01"))
    # F-03: this line's own discount; the whole line, not each unit.
    discount = DiscountInputSerializer(required=False, allow_null=True)


class SalePaymentPartsSerializer(serializers.Serializer):
    """F-04: how a mixed receipt is split; the parts add up to the receipt's total.

    ``bonus`` is the customer's points (F-10): a receipt with one stays "mixed" even when
    the points cover all of it."""

    cash = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False)
    card = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False)
    debt = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False)
    bonus = serializers.DecimalField(max_digits=14, decimal_places=2, min_value=Decimal("0"), required=False)


class SaleNewCustomerSerializer(serializers.Serializer):
    """A customer saved into the base together with the sale (2026-12-22): cash, card or credit.

    Only the first name is a must. A number is kept as "+" and its digits, so the same number
    typed at the till, on the phone or in an import file reads the same."""

    first_name = serializers.CharField(max_length=75)
    last_name = serializers.CharField(max_length=74, required=False, allow_blank=True, default="")
    phone_number = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")
    phone_number_2 = serializers.CharField(max_length=20, required=False, allow_blank=True, default="")

    def _phone(self, value):
        digits = phone_digits(value)
        # "+998" alone is what an empty phone field leaves behind.
        if digits in ("", "998"):
            return ""
        if not PHONE_MIN_DIGITS <= len(digits) <= 15:
            raise serializers.ValidationError("Telefon raqamini to‘liq kiriting yoki bo‘sh qoldiring.")
        return "+998" + digits if len(digits) == PHONE_KEY_LENGTH else "+" + digits

    def validate_phone_number(self, value):
        return self._phone(value)

    def validate_phone_number_2(self, value):
        return self._phone(value)

    def validate(self, attrs):
        return {
            "name": " ".join(part for part in (attrs["first_name"], attrs["last_name"]) if part),
            "phone_number": attrs["phone_number"],
            "phone_number_2": attrs["phone_number_2"],
        }


class SaleCreateInputSerializer(serializers.Serializer):
    debt_due_date = serializers.DateField(required=False, allow_null=True)
    expected_tax_settings = serializers.JSONField(required=False)
    items = SaleCreateItemInputSerializer(many=True)
    payment_type = serializers.ChoiceField(choices=["cash", "card", "debt", "mixed"], default="cash")
    # Only with payment_type "mixed".
    payments = SalePaymentPartsSerializer(required=False, allow_null=True)
    counterparty_id = serializers.IntegerField(required=False, allow_null=True)
    # Instead of counterparty_id: the customer is new, or found by the number.
    new_customer = SaleNewCustomerSerializer(required=False, allow_null=True)
    # The till's wholesale boxes: Ulgurji 1, and the hidden Ulgurji 2 (catalog.view_wholesale2).
    is_partner_sale = serializers.BooleanField(default=False)
    wholesale2 = serializers.BooleanField(default=False)
    idempotency_key = serializers.CharField(max_length=64, required=False, allow_null=True, allow_blank=True)
    # Sent again after the till showed the over-limit warning; only a user with
    # sales.manage_debt_limit can confirm it.
    allow_over_limit = serializers.BooleanField(default=False)
    # F-03: a discount on the whole receipt, shared among the lines.
    discount = DiscountInputSerializer(required=False, allow_null=True)
    # F-11: the till's promotion quote, sent back as it was shown ([] when none applied).
    # Left out, the sale gets no promotions (apps that predate them).
    promotions = PromotionClaimSerializer(many=True, required=False, allow_null=True, max_length=200)
    # The till's USD sale: the receipt in dollars at the shop's rate the till showed.
    currency = serializers.ChoiceField(choices=["UZS", "USD"], default="UZS")
    usd_rate = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"), required=False, allow_null=True)

    def validate(self, attrs):
        if attrs.get('new_customer') and attrs.get('counterparty_id'):
            raise serializers.ValidationError(
                {'new_customer': 'Mijozni ro‘yxatdan tanlang yoki yangisini kiriting: ikkalasi birga bo‘lmaydi.'}
            )
        if attrs.get('currency') == 'USD' and not attrs.get('usd_rate'):
            raise serializers.ValidationError({'usd_rate': 'USD savdo uchun kurs (1 USD = ? UZS) kerak.'})
        mixed = attrs['payment_type'] == 'mixed'
        parts = attrs.get('payments') or {}
        if mixed and not any(parts.values()):
            raise serializers.ValidationError(
                {'payments': 'Aralash to‘lovda naqd, karta, nasiya yoki bonus summasi kiritilishi kerak.'}
            )
        if not mixed and parts:
            raise serializers.ValidationError({'payments': 'To‘lov qismlari faqat aralash to‘lovda yuboriladi.'})
        on_credit = attrs['payment_type'] == 'debt' or (mixed and parts.get('debt'))
        if 'debt_due_date' in attrs and not on_credit:
            raise serializers.ValidationError({'debt_due_date': 'Qaytarish sanasi faqat nasiya savdosida belgilanadi.'})
        return attrs


class SaleVoidSerializer(serializers.Serializer):
    idempotency_key = serializers.CharField(max_length=64, required=False, allow_blank=False)
    reason = serializers.CharField(required=True, allow_blank=False)


class SaleItemVoidSerializer(serializers.Serializer):
    idempotency_key = serializers.CharField(max_length=64, required=False, allow_blank=False)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    reason = serializers.CharField(required=True, allow_blank=False)


class B2BAcceptItemSerializer(serializers.Serializer):
    sale_item_id = serializers.IntegerField()
    accepted_quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.000"))
    target_category_id = serializers.IntegerField(required=False, allow_null=True)
    # A new category the receiving shop names while accepting (2026-12-17).
    target_category_name = serializers.CharField(required=False, allow_blank=True, max_length=150, default="")
    target_variant_id = serializers.IntegerField(required=False, allow_null=True)


class B2BAcceptInputSerializer(serializers.Serializer):
    operation_id = serializers.UUIDField(required=False, write_only=True)
    items = B2BAcceptItemSerializer(many=True)


class B2BRejectInputSerializer(serializers.Serializer):
    operation_id = serializers.UUIDField(required=False, write_only=True)
    reason = serializers.CharField(required=True, allow_blank=False)


class B2BReturnItemInputSerializer(serializers.Serializer):
    sale_item_id = serializers.IntegerField(min_value=1)
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))


class B2BReturnInputSerializer(serializers.Serializer):
    operation_id = serializers.UUIDField(required=False, write_only=True)
    idempotency_key = serializers.CharField(max_length=64, allow_blank=False)
    reason = serializers.CharField(required=True, allow_blank=False)
    items = B2BReturnItemInputSerializer(many=True, allow_empty=False)


class B2BReturnDiscrepancyCloseInputSerializer(serializers.Serializer):
    operation_id = serializers.UUIDField(required=False, write_only=True)
    idempotency_key = serializers.CharField(max_length=64, allow_blank=False)
    reason = serializers.CharField(required=True, allow_blank=False)
    items = B2BReturnItemInputSerializer(many=True, allow_empty=False)


class B2BIncomingSaleItemSerializer(ReceiptProductSerializer):

    class Meta:
        model = SaleItem
        fields = [
            "id",
            "product_name",
            "product_variant_name",
            "product_sku",
            "product_barcode",
            "unit",
            "mxik", "package_code",
            "quantity",
            "unit_price",
            "status",
            "b2b_accepted_quantity",
            "voided_quantity",
            "b2b_rejected_quantity",
            "b2b_return_pending_quantity",
            "b2b_discrepancy_closed_quantity",
        ]
        read_only_fields = fields


class B2BIncomingSaleSerializer(serializers.ModelSerializer):
    source_tenant_name = serializers.CharField(source="tenant.name", read_only=True)
    items = B2BIncomingSaleItemSerializer(many=True, read_only=True)

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_number",
            "source_tenant_name",
            "currency",
            "total_amount",
            "refunded_amount",
            "net_amount",
            "status",
            "b2b_expires_at",
            "items",
            "created_at",
        ]
        read_only_fields = fields


class NotificationOutputSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = ["id", "recipient", "type", "title", "message", "link", "is_read", "created_at"]
        read_only_fields = fields


class PublicReceiptItemSerializer(ReceiptProductSerializer):
    discount = LineDiscountSerializer(source="discount_snapshot", read_only=True, allow_null=True)
    promotion = LinePromotionSerializer(source="promotion_snapshot", read_only=True, allow_null=True)

    class Meta:
        model = SaleItem
        fields = [
            "id",
            "product_name",
            "product_variant_name",
            "unit",
            "mxik", "package_code",
            "quantity",
            "voided_quantity",
            "status",
            "unit_price",
            "total_price",
            "net_amount", "tax_amount", "tax_rate",
            "discount",
            "promotion",
        ]
        read_only_fields = fields


class PublicReceiptSerializer(serializers.ModelSerializer):
    store_name = serializers.SerializerMethodField()
    store_address = serializers.SerializerMethodField()
    store_phone = serializers.SerializerMethodField()
    receipt_snapshot = serializers.SerializerMethodField()
    payment_type_display = serializers.SerializerMethodField()
    payment_parts = serializers.SerializerMethodField()
    status_display = serializers.CharField(source="get_status_display", read_only=True)
    discount = SaleDiscountSerializer(source="discount_snapshot", read_only=True, allow_null=True)
    promotion = SalePromotionSerializer(source="promotion_snapshot", read_only=True, allow_null=True)
    bonus = SaleBonusSerializer(source="bonus_snapshot", read_only=True, allow_null=True)
    items = serializers.SerializerMethodField()

    class Meta:
        model = Sale
        fields = [
            "receipt_number",
            "store_name",
            "store_address",
            "store_phone",
            "currency",
            "total_amount",
            "subtotal_amount", "tax_amount", "receipt_snapshot",
            "discount",
            "promotion",
            "bonus",
            "refunded_amount",
            "net_amount",
            "payment_type",
            "payment_type_display",
            "payment_parts",
            "status",
            "status_display",
            "created_at",
            "items",
        ]
        read_only_fields = fields

    def get_payment_type_display(self, obj) -> str:
        return payments.label(obj)

    def get_payment_parts(self, obj) -> dict:
        return payments.parts_text(payments.sale_parts(obj))

    def get_items(self, obj) -> list[dict]:
        return sorted(PublicReceiptItemSerializer(obj.items.all(), many=True).data, key=lambda item: item["id"])

    def get_receipt_snapshot(self, obj) -> dict:
        return public_receipt_snapshot(obj)

    def get_store_name(self, obj) -> str:
        return document_store(obj, "store_name", lambda: obj.tenant.name)

    def get_store_address(self, obj) -> str:
        return document_store(obj, "store_address", lambda: obj.tenant.address)

    def get_store_phone(self, obj) -> str:
        return document_store(obj, "receipt_phone", lambda: obj.tenant.receipt_phone)


class SaleListQuerySerializer(serializers.Serializer):
    date_from = serializers.DateField(required=False)
    date_to = serializers.DateField(required=False)
    status = serializers.ChoiceField(choices=Sale.STATUS_CHOICES, required=False)
    currency = serializers.ChoiceField(choices=Sale.CURRENCY_CHOICES, required=False)
    payment_type = serializers.ChoiceField(choices=Sale.PAYMENT_CHOICES, required=False)
    counterparty_id = serializers.IntegerField(required=False, min_value=1)
    b2b_only = serializers.BooleanField(required=False)

    def validate(self, attrs):
        if attrs.get('date_from') and attrs.get('date_to') and attrs['date_from'] > attrs['date_to']:
            raise serializers.ValidationError('Boshlanish sanasi tugash sanasidan katta bo‘lmaydi.')
        return attrs


class DebtLimitInputSerializer(serializers.Serializer):
    """A customer's credit limit in UZS; 0 means no credit at all."""

    limit_uzs = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0"), max_value=Decimal("999999999999.99")
    )


class DebtLimitOutputSerializer(serializers.Serializer):
    counterparty_id = serializers.IntegerField()
    counterparty_name = serializers.CharField()
    limit_uzs = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    debt_uzs = serializers.DecimalField(max_digits=14, decimal_places=2)
    available_uzs = serializers.DecimalField(max_digits=14, decimal_places=2, allow_null=True)
    updated_at = serializers.DateTimeField(allow_null=True)
    updated_by_name = serializers.CharField(allow_null=True)
    can_manage = serializers.BooleanField()


class PosSettingsSerializer(serializers.Serializer):
    """Send only the settings to change."""

    # Where this shop's sale and debt messages go: its own group, the owner, or both.
    sale_message_target = serializers.ChoiceField(choices=MESSAGE_TARGET_CHOICES, required=False)
    debt_message_target = serializers.ChoiceField(choices=MESSAGE_TARGET_CHOICES, required=False)
    # F-03: the most any one line may be discounted by staff (the owner has no limit).
    max_discount_percent = serializers.DecimalField(
        max_digits=5, decimal_places=2, min_value=Decimal("0"), max_value=Decimal("100"), required=False
    )

    def validate(self, attrs):
        if not attrs and "cart_alert_target" in self.initial_data:
            # Phone apps up to 2.2.4 still offer the removed cleared-cart message.
            raise serializers.ValidationError(
                {"cart_alert_target": "To‘lovsiz savat xabari olib tashlandi. Ilovani yangilang."}
            )
        if not attrs:
            raise serializers.ValidationError("O‘zgartiriladigan sozlamani yuboring.")
        return attrs


class PosSettingsOutputSerializer(serializers.Serializer):
    sale_message_target = serializers.ChoiceField(choices=MESSAGE_TARGET_CHOICES)
    debt_message_target = serializers.ChoiceField(choices=MESSAGE_TARGET_CHOICES)
    # The shop's own switches for these messages (edited with the shop's settings).
    notify_on_sale = serializers.BooleanField()
    notify_on_debt = serializers.BooleanField()
    # The owner's other shops that send to this same group, for a warning.
    telegram_group_shared_with = serializers.ListField(child=serializers.CharField())
    # Always "none": phone apps up to 2.2.4 refuse a reply without it. The message is gone.
    cart_alert_target = serializers.CharField()
    max_discount_percent = serializers.DecimalField(max_digits=5, decimal_places=2)
    can_manage = serializers.BooleanField()
    # Hints for the settings screen: where a message could actually go today.
    owner_telegram_linked = serializers.BooleanField()
    telegram_group_set = serializers.BooleanField()
    # For the till: whether this user may give a discount, and up to what percent of a
    # line (null: no limit, the shop owner).
    can_give_discount = serializers.BooleanField()
    discount_limit_percent = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)
    # How many promotions run today (F-11): the till quotes the cart only when there are some.
    promotions_running = serializers.IntegerField()
    # Bonus points (F-10): whether this user may pay with them, how many tiers earn them
    # today, and how much of a receipt they may cover.
    can_use_bonus = serializers.BooleanField()
    can_sell_in_usd = serializers.BooleanField()
    bonus_rules_running = serializers.IntegerField()
    bonus_max_spend_percent = serializers.DecimalField(max_digits=5, decimal_places=2)
