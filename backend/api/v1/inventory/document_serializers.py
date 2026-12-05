from decimal import ROUND_HALF_UP, Decimal

from django.utils import timezone
from rest_framework import serializers

from api.serializers import SensitiveCostSerializerMixin, SensitiveSupplierSerializerMixin
from apps.catalog.models import ProductVariant
from apps.inventory.models import StockBatch, Supplier, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services.document_service import MAX_LINES, document_cost_totals, line_cost, line_unit_cost
from apps.inventory.services.supplier_ledger_service import balances as supplier_balances

from .serializers import InventoryIdempotencyInputSerializer


def _user_name(user):
    if user is None:
        return ""
    return user.get_full_name() or user.username


def money_map(totals):
    """{currency: "123.45"} in a fixed order, for totals and balances."""
    return {
        currency: str(Decimal(amount).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
        for currency, amount in sorted(totals.items())
    }


class SupplierSerializer(SensitiveCostSerializerMixin, serializers.ModelSerializer):
    """A supplier card. ``balances`` is what the shop owes the supplier per currency
    (negative: an advance the supplier holds); it needs ``catalog.view_cost_price``."""

    cost_fields = ("balances",)
    created_by_name = serializers.SerializerMethodField()
    balances = serializers.SerializerMethodField()

    class Meta:
        model = Supplier
        fields = [
            "id",
            "name",
            "phone_number",
            "director_phone",
            "accountant_phone",
            "tax_id",
            "legal_name",
            "legal_address",
            "note",
            "is_active",
            "created_at",
            "updated_at",
            "created_by_name",
            "balances",
        ]
        read_only_fields = fields

    def get_created_by_name(self, obj) -> str:
        return _user_name(obj.created_by)

    def get_balances(self, obj) -> dict:
        known = self.context.get("supplier_balances")
        if known is None:
            known = supplier_balances(obj.tenant_id, [obj.pk]) if self.context.get("request") else {}
        return money_map(known.get(obj.pk, {}))


class SupplierWriteSerializer(serializers.Serializer):
    """Shape only; SupplierService trims, validates and checks the unique name."""

    name = serializers.CharField(required=False, allow_blank=True, max_length=400)
    phone_number = serializers.CharField(required=False, allow_blank=True, max_length=64)
    director_phone = serializers.CharField(required=False, allow_blank=True, max_length=64)
    accountant_phone = serializers.CharField(required=False, allow_blank=True, max_length=64)
    tax_id = serializers.CharField(required=False, allow_blank=True, max_length=32)
    legal_name = serializers.CharField(required=False, allow_blank=True, max_length=400)
    legal_address = serializers.CharField(required=False, allow_blank=True, max_length=800)
    note = serializers.CharField(required=False, allow_blank=True, max_length=4000, trim_whitespace=False)


class WarehouseDocumentLineInputSerializer(serializers.Serializer):
    id = serializers.IntegerField(required=False, min_value=1)
    product_variant_id = serializers.PrimaryKeyRelatedField(
        queryset=ProductVariant.objects.select_related("product__category"), source="product_variant"
    )
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    cost_price = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    batch_code = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")
    expires_on = serializers.DateField(required=False, allow_null=True)
    batch_id = serializers.PrimaryKeyRelatedField(
        queryset=StockBatch.objects.all(), source="batch", required=False, allow_null=True
    )
    reason = serializers.ChoiceField(
        choices=WarehouseDocumentLine.REASON_CHOICES, required=False, allow_blank=True, default=""
    )
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")

    def validate_product_variant_id(self, value):
        if value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Tovar ushbu do‘konga tegishli emas.")
        return value

    def validate_batch_id(self, value):
        if value is not None and value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Partiya ushbu do‘konga tegishli emas.")
        return value


class WarehouseDocumentWriteSerializer(InventoryIdempotencyInputSerializer):
    kind = serializers.ChoiceField(choices=WarehouseDocument.KIND_CHOICES, required=False)
    supplier_id = serializers.PrimaryKeyRelatedField(
        queryset=Supplier.objects.all(), source="supplier", required=False, allow_null=True
    )
    invoice_number = serializers.CharField(max_length=64, required=False, allow_blank=True)
    invoice_date = serializers.DateField(required=False, allow_null=True)
    payment_due_on = serializers.DateField(
        required=False, allow_null=True, error_messages={"invalid": "Sanani YYYY-MM-DD ko‘rinishida kiriting."}
    )
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    lines = WarehouseDocumentLineInputSerializer(many=True, required=False)

    def validate_supplier_id(self, value):
        if value is not None and value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Ta’minotchi ushbu do‘konga tegishli emas.")
        return value

    def validate_lines(self, value):
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"Bitta hujjatda ko‘pi bilan {MAX_LINES} ta qator bo‘lishi mumkin.")
        return value


class WarehouseDocumentCancelSerializer(InventoryIdempotencyInputSerializer):
    reason = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")


class WarehouseDocumentLineOutputSerializer(SensitiveCostSerializerMixin, serializers.ModelSerializer):
    cost_fields = ("cost_price", "cost_total")
    product_name = serializers.CharField(source="product_variant.product.name", read_only=True)
    variant_name = serializers.CharField(source="product_variant.name", read_only=True)
    sku = serializers.CharField(source="product_variant.sku", read_only=True)
    code = serializers.CharField(source="product_variant.code", read_only=True)
    barcode = serializers.CharField(source="product_variant.barcode", read_only=True, allow_null=True)
    mxik = serializers.CharField(source="product_variant.mxik", read_only=True, allow_null=True)
    unit = serializers.CharField(source="product_variant.unit", read_only=True)
    currency = serializers.CharField(source="product_variant.currency", read_only=True)
    sale_price = serializers.DecimalField(
        source="product_variant.price_recommended", max_digits=12, decimal_places=2, read_only=True
    )
    reason_label = serializers.CharField(source="get_reason_display", read_only=True)
    batch_label = serializers.SerializerMethodField()
    stock_quantity = serializers.SerializerMethodField()
    cost_price = serializers.SerializerMethodField()
    cost_total = serializers.SerializerMethodField()

    class Meta:
        model = WarehouseDocumentLine
        fields = [
            "id",
            "position",
            "product_variant",
            "product_name",
            "variant_name",
            "sku",
            "code",
            "barcode",
            "mxik",
            "unit",
            "currency",
            "quantity",
            "cost_price",
            "cost_total",
            "sale_price",
            "batch",
            "batch_label",
            "batch_code",
            "expires_on",
            "reason",
            "reason_label",
            "note",
            "movement",
            "stock_quantity",
        ]
        read_only_fields = fields

    def _cost(self, obj):
        return line_unit_cost(obj, self.context.get("stock_costs"))

    def get_cost_price(self, obj) -> str | None:
        cost = self._cost(obj)
        return None if cost is None else str(cost)

    def get_cost_total(self, obj) -> str | None:
        cost = self._cost(obj)
        return None if cost is None else str(line_cost(obj.quantity, cost))

    def get_batch_label(self, obj) -> str:
        batch = obj.batch
        if batch is None:
            return ""
        parts = [batch.batch_code or f"#{batch.pk}"]
        if batch.expires_on:
            parts.append(batch.expires_on.isoformat())
        return " · ".join(parts)

    def get_stock_quantity(self, obj) -> str | None:
        quantities = self.context.get("stock_quantities")
        if quantities is None:
            return None
        value = quantities.get(obj.product_variant_id)
        return str(value) if value is not None else "0.000"


class WarehouseDocumentListSerializer(
    SensitiveCostSerializerMixin, SensitiveSupplierSerializerMixin, serializers.ModelSerializer
):
    cost_fields = ("cost_totals", "paid_totals")
    supplier_fields = ("supplier", "supplier_name", "payment_status", "payment_overdue")
    display_number = serializers.CharField(read_only=True)
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)
    status_label = serializers.CharField(source="get_status_display", read_only=True)
    supplier_name = serializers.SerializerMethodField()
    lines_count = serializers.SerializerMethodField()
    cost_totals = serializers.SerializerMethodField()
    payment_status = serializers.SerializerMethodField()
    payment_overdue = serializers.SerializerMethodField()
    paid_totals = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    completed_by_name = serializers.SerializerMethodField()

    class Meta:
        model = WarehouseDocument
        fields = [
            "id",
            "kind",
            "kind_label",
            "number",
            "display_number",
            "status",
            "status_label",
            "supplier",
            "supplier_name",
            "invoice_number",
            "invoice_date",
            "payment_due_on",
            "note",
            "lines_count",
            "cost_totals",
            "payment_status",
            "payment_overdue",
            "paid_totals",
            "created_by_name",
            "created_at",
            "completed_by_name",
            "completed_at",
            "cancelled_at",
            "cancel_reason",
        ]
        read_only_fields = fields

    def get_supplier_name(self, obj) -> str:
        if obj.status == WarehouseDocument.STATUS_COMPLETED:
            return obj.supplier_name
        return obj.supplier.name if obj.supplier_id else ""

    def get_lines_count(self, obj) -> int:
        count = getattr(obj, "lines_count", None)
        return count if count is not None else obj.lines.count()

    def _lines(self, obj):
        cache = getattr(obj, "_prefetched_objects_cache", {})
        return (
            list(cache["lines"])
            if "lines" in cache
            else list(obj.lines.select_related("product_variant__product__category", "batch"))
        )

    def get_cost_totals(self, obj) -> dict:
        page_totals = self.context.get("document_cost_totals")
        if page_totals is not None:
            return money_map(page_totals.get(obj.pk, {}))
        return money_map(document_cost_totals(self._lines(obj), self.context.get("stock_costs")))

    def _payment(self, obj):
        # Filled by the view from SupplierLedgerService's document_payments(); only a
        # completed intake with a supplier has one.
        return (self.context.get("document_payments") or {}).get(obj.pk)

    def get_payment_status(self, obj) -> str | None:
        """``paid``, ``partial`` or ``unpaid``; null when the document is not a supplier's intake."""
        payment = self._payment(obj)
        return payment["status"] if payment else None

    def get_payment_overdue(self, obj) -> bool:
        payment = self._payment(obj)
        return bool(
            payment
            and payment["status"] != "paid"
            and obj.payment_due_on
            and obj.payment_due_on < timezone.localdate()
        )

    def get_paid_totals(self, obj) -> dict | None:
        payment = self._payment(obj)
        return money_map(payment["paid"]) if payment else None

    def get_created_by_name(self, obj) -> str:
        return _user_name(obj.created_by)

    def get_completed_by_name(self, obj) -> str:
        return _user_name(obj.completed_by)


class WarehouseDocumentDetailSerializer(WarehouseDocumentListSerializer):
    cost_fields = ("cost_totals", "paid_totals", "expected_profit")
    lines = serializers.SerializerMethodField()
    sale_totals = serializers.SerializerMethodField()
    expected_profit = serializers.SerializerMethodField()
    cancelled_by_name = serializers.SerializerMethodField()
    supplier_tax_id = serializers.SerializerMethodField()

    class Meta(WarehouseDocumentListSerializer.Meta):
        fields = WarehouseDocumentListSerializer.Meta.fields + [
            "lines",
            "sale_totals",
            "expected_profit",
            "cancelled_by_name",
            "supplier_tax_id",
        ]
        read_only_fields = fields

    supplier_fields = ("supplier", "supplier_name", "supplier_tax_id", "payment_status", "payment_overdue")

    def get_lines(self, obj) -> list:
        return WarehouseDocumentLineOutputSerializer(self._lines(obj), many=True, context=self.context).data

    def get_sale_totals(self, obj) -> dict:
        totals = {}
        for line in self._lines(obj):
            currency = line.product_variant.currency
            totals[currency] = (
                totals.get(currency, Decimal("0")) + line.quantity * line.product_variant.price_recommended
            )
        return money_map(totals)

    def get_expected_profit(self, obj) -> dict | None:
        if obj.kind != WarehouseDocument.KIND_INTAKE:
            return None
        sale, cost = {}, {}
        for line in self._lines(obj):
            if line.cost_price is None:
                return None
            currency = line.product_variant.currency
            sale[currency] = sale.get(currency, Decimal("0")) + line.quantity * line.product_variant.price_recommended
            cost[currency] = cost.get(currency, Decimal("0")) + line.quantity * line.cost_price
        return money_map({currency: sale[currency] - cost[currency] for currency in sale})

    def get_cancelled_by_name(self, obj) -> str:
        return _user_name(obj.cancelled_by)

    def get_supplier_tax_id(self, obj) -> str:
        return obj.supplier.tax_id if obj.supplier_id else ""
