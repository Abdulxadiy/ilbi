from decimal import ROUND_HALF_UP, Decimal

from django.utils import timezone
from rest_framework import serializers

from api.serializers import (
    SensitiveCostSerializerMixin,
    SensitiveSupplierSerializerMixin,
    SensitiveWholesale2SerializerMixin,
)
from apps.catalog import wholesale
from apps.accounts.services.deputy_service import acting_name
from apps.catalog.models import Category, ProductVariant
from apps.inventory.models import StockBatch, Supplier, SupplierLedgerEntry, WarehouseDocument, WarehouseDocumentLine
from apps.inventory.services.document_service import MAX_LINES, document_cost_totals, line_cost, line_unit_cost
from apps.inventory.services.stocktake_service import MAX_COUNT, stocktake_summary
from apps.inventory.services.supplier_ledger_service import balances as supplier_balances

from .serializers import InventoryIdempotencyInputSerializer


def line_sale_price(line):
    """What a line's goods sell for: an intake's new Sotuv narxi, otherwise the current one."""
    if line.new_price_recommended is not None:
        return line.new_price_recommended
    return line.product_variant.price_recommended


def _user_name(user, obj=None, when=None):
    """The person's name; a deputy's action reads "<owner> nomidan <deputy>"."""
    if user is None:
        return ""
    tenant_id = getattr(obj, "tenant_id", None)
    if tenant_id is None:
        return user.get_full_name() or user.username
    return acting_name(user, tenant_id, getattr(obj, when, None) if when else None, fallback="")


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
        return _user_name(obj.created_by, obj, "created_at")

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
    # Intake only: the sale prices the product gets when the document is completed (Ulgurji 1,
    # Ulgurji 2, Sotuv narxi). Setting them needs "Mahsulotni tahrirlash" (catalog.change_product);
    # a line sent without them keeps its own. Ulgurji 2 is kept only from those who may see it.
    new_price_partner = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    new_price_min = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )
    new_price_recommended = serializers.DecimalField(
        max_digits=12, decimal_places=2, min_value=Decimal("0"), required=False, allow_null=True
    )

    def validate_product_variant_id(self, value):
        if value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Tovar ushbu do‘konga tegishli emas.")
        return value

    def validate(self, attrs):
        if not wholesale.can_see(self.context.get("request")):
            attrs.pop("new_price_min", None)
        return attrs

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
    # Intake with a supplier: taken on credit, paid at once or part paid. "paid" and "partial"
    # write the payment when the document is completed and need "inventory.pay_supplier".
    payment_terms = serializers.ChoiceField(
        choices=WarehouseDocument.TERMS_CHOICES, required=False, allow_blank=True,
        error_messages={"invalid_choice": "Nasiyaga, naqdga yoki qisman to‘labni tanlang."},
    )
    payment_method = serializers.ChoiceField(
        choices=SupplierLedgerEntry.METHOD_CHOICES, required=False, allow_blank=True,
        error_messages={"invalid_choice": "To‘lov usulini tanlang."},
    )
    paid_now_amount = serializers.DecimalField(
        max_digits=14, decimal_places=2, min_value=Decimal("0.01"), required=False, allow_null=True,
        error_messages={"min_value": "Summa musbat bo‘lsin.", "invalid": "Summani raqam bilan kiriting."},
    )
    paid_now_currency = serializers.ChoiceField(
        choices=SupplierLedgerEntry.CURRENCY_CHOICES, required=False, allow_blank=True,
        error_messages={"invalid_choice": "Valyuta UZS yoki USD bo‘lsin."},
    )
    note = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    lines = WarehouseDocumentLineInputSerializer(many=True, required=False)
    # Stocktake only: count one category (with its subcategories) or one supplier's goods.
    scope_category_id = serializers.PrimaryKeyRelatedField(
        queryset=Category.objects.all(), source="scope_category", required=False, allow_null=True
    )
    scope_supplier_id = serializers.PrimaryKeyRelatedField(
        queryset=Supplier.objects.all(), source="scope_supplier", required=False, allow_null=True
    )

    def validate_supplier_id(self, value):
        if value is not None and value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Ta’minotchi ushbu do‘konga tegishli emas.")
        return value

    def validate_scope_category_id(self, value):
        if value is not None and value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Kategoriya ushbu do‘konga tegishli emas.")
        return value

    def validate_scope_supplier_id(self, value):
        if value is not None and value.tenant_id != self.context["tenant"].pk:
            raise serializers.ValidationError("Ta’minotchi ushbu do‘konga tegishli emas.")
        return value

    def validate_lines(self, value):
        if len(value) > MAX_LINES:
            raise serializers.ValidationError(f"Bitta hujjatda ko‘pi bilan {MAX_LINES} ta qator bo‘lishi mumkin.")
        return value


class WarehouseDocumentCancelSerializer(InventoryIdempotencyInputSerializer):
    reason = serializers.CharField(max_length=2000, required=False, allow_blank=True, default="")


class WarehouseDocumentLineOutputSerializer(
    SensitiveWholesale2SerializerMixin, SensitiveCostSerializerMixin, serializers.ModelSerializer
):
    cost_fields = ("cost_price", "cost_total")
    wholesale2_fields = ("current_price_min", "new_price_min")
    product_name = serializers.CharField(source="product_variant.product.name", read_only=True)
    variant_name = serializers.CharField(source="product_variant.name", read_only=True)
    sku = serializers.CharField(source="product_variant.sku", read_only=True)
    barcode = serializers.CharField(source="product_variant.barcode", read_only=True, allow_null=True)
    mxik = serializers.CharField(source="product_variant.mxik", read_only=True, allow_null=True)
    unit = serializers.CharField(source="product_variant.unit", read_only=True)
    currency = serializers.CharField(source="product_variant.currency", read_only=True)
    # The intake's new recommended price when it sets one, otherwise the product's current price.
    sale_price = serializers.SerializerMethodField()
    current_price_partner = serializers.DecimalField(
        source="product_variant.price_partner", max_digits=12, decimal_places=2, read_only=True
    )
    current_price_min = serializers.DecimalField(
        source="product_variant.price_min", max_digits=12, decimal_places=2, read_only=True
    )
    current_price_recommended = serializers.DecimalField(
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
            "barcode",
            "mxik",
            "unit",
            "currency",
            "quantity",
            "cost_price",
            "cost_total",
            "sale_price",
            "current_price_partner",
            "current_price_min",
            "current_price_recommended",
            "new_price_partner",
            "new_price_min",
            "new_price_recommended",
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

    def get_sale_price(self, obj) -> str:
        return str(line_sale_price(obj))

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
    cost_fields = ("cost_totals", "paid_totals", "paid_now_amount", "paid_now_currency")
    supplier_fields = (
        "supplier",
        "supplier_name",
        "payment_terms",
        "payment_method",
        "paid_now_amount",
        "paid_now_currency",
        "payment_status",
        "payment_overdue",
        "scope_supplier",
        "scope_supplier_name",
    )
    display_number = serializers.CharField(read_only=True)
    scope_category_name = serializers.SerializerMethodField()
    scope_supplier_name = serializers.SerializerMethodField()
    scope_label = serializers.SerializerMethodField()
    completion_pending = serializers.BooleanField(read_only=True)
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
            "payment_terms",
            "payment_method",
            "paid_now_amount",
            "paid_now_currency",
            "note",
            "scope_category",
            "scope_category_name",
            "scope_supplier",
            "scope_supplier_name",
            "scope_label",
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
            "completion_pending",
            "completion_error",
        ]
        read_only_fields = fields

    def get_supplier_name(self, obj) -> str:
        if obj.status == WarehouseDocument.STATUS_COMPLETED:
            return obj.supplier_name
        return obj.supplier.name if obj.supplier_id else ""

    def get_scope_category_name(self, obj) -> str:
        return obj.scope_category.name if obj.scope_category_id else ""

    def get_scope_supplier_name(self, obj) -> str:
        return obj.scope_supplier.name if obj.scope_supplier_id else ""

    def get_scope_label(self, obj) -> str:
        """The part a stocktake covers, in words anyone may read (no supplier name)."""
        if obj.kind != WarehouseDocument.KIND_STOCKTAKE:
            return ""
        if obj.scope_category_id:
            return f"Kategoriya: {obj.scope_category.name}"
        if obj.scope_supplier_id:
            return "Bitta ta’minotchi tovarlari"
        return "Barcha tovarlar"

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
        return _user_name(obj.created_by, obj, "created_at")

    def get_completed_by_name(self, obj) -> str:
        return _user_name(obj.completed_by, obj, "completed_at")


class WarehouseDocumentDetailSerializer(WarehouseDocumentListSerializer):
    """A document with its lines. A stocktake can hold thousands of counted products,
    so its lines are read page by page from the counts endpoint; here it carries
    ``stocktake`` (counts and sale-price values) and ``stocktake_cost`` (cost values)."""

    cost_fields = (
        *WarehouseDocumentListSerializer.cost_fields, "expected_profit", "stocktake_cost", "bundle_cost",
    )
    lines = serializers.SerializerMethodField()
    bundle = serializers.SerializerMethodField()
    bundle_cost = serializers.SerializerMethodField()
    sale_totals = serializers.SerializerMethodField()
    expected_profit = serializers.SerializerMethodField()
    cancelled_by_name = serializers.SerializerMethodField()
    supplier_tax_id = serializers.SerializerMethodField()
    stocktake = serializers.SerializerMethodField()
    stocktake_cost = serializers.SerializerMethodField()

    class Meta(WarehouseDocumentListSerializer.Meta):
        fields = WarehouseDocumentListSerializer.Meta.fields + [
            "lines",
            "sale_totals",
            "expected_profit",
            "cancelled_by_name",
            "supplier_tax_id",
            "stocktake",
            "stocktake_cost",
            "bundle",
            "bundle_cost",
        ]
        read_only_fields = fields

    supplier_fields = (*WarehouseDocumentListSerializer.supplier_fields, "supplier_tax_id")

    def _summary(self, obj):
        if obj.kind != WarehouseDocument.KIND_STOCKTAKE:
            return None
        cached = getattr(obj, "_stocktake_summary", None)
        if cached is None:
            cached = obj._stocktake_summary = stocktake_summary(obj)
        return cached

    def get_stocktake(self, obj) -> dict | None:
        summary = self._summary(obj)
        if summary is None:
            return None
        counts, sale, _ = summary
        return {**counts, "shortage_sale": money_map(sale["shortage"]), "surplus_sale": money_map(sale["surplus"])}

    def get_stocktake_cost(self, obj) -> dict | None:
        summary = self._summary(obj)
        if summary is None:
            return None
        _, _, cost = summary
        return {"shortage": money_map(cost["shortage"]), "surplus": money_map(cost["surplus"])}

    def get_cost_totals(self, obj) -> dict:
        summary = self._summary(obj)
        if summary is None:
            return super().get_cost_totals(obj)
        _, _, cost = summary
        net = dict(cost["surplus"])
        for currency, amount in cost["shortage"].items():
            net[currency] = net.get(currency, Decimal("0")) - amount
        return money_map(net)

    def get_lines(self, obj) -> list:
        if obj.kind == WarehouseDocument.KIND_STOCKTAKE:
            return []
        return WarehouseDocumentLineOutputSerializer(self._lines(obj), many=True, context=self.context).data

    def get_sale_totals(self, obj) -> dict:
        if obj.kind == WarehouseDocument.KIND_STOCKTAKE:
            return {}
        totals = {}
        for line in self._lines(obj):
            currency = line.product_variant.currency
            totals[currency] = totals.get(currency, Decimal("0")) + line.quantity * line_sale_price(line)
        return money_map(totals)

    def get_expected_profit(self, obj) -> dict | None:
        if obj.kind != WarehouseDocument.KIND_INTAKE:
            return None
        sale, cost = {}, {}
        for line in self._lines(obj):
            if line.cost_price is None:
                return None
            currency = line.product_variant.currency
            sale[currency] = sale.get(currency, Decimal("0")) + line.quantity * line_sale_price(line)
            cost[currency] = cost.get(currency, Decimal("0")) + line.quantity * line.cost_price
        return money_map({currency: sale[currency] - cost[currency] for currency in sale})

    def get_cancelled_by_name(self, obj) -> str:
        return _user_name(obj.cancelled_by, obj, "cancelled_at")

    def get_supplier_tax_id(self, obj) -> str:
        return obj.supplier.tax_id if obj.supplier_id else ""

    def _bundle(self, obj):
        """What this bundle document moves (F-12): a completed one keeps what actually
        moved, a draft is shown from the recipe as it stands right now."""
        if obj.kind not in WarehouseDocument.BUNDLE_KINDS:
            return None
        cached = getattr(obj, "_bundle_view", None)
        if cached is not None:
            return cached
        if obj.status == WarehouseDocument.STATUS_COMPLETED:
            line = next(iter(self._lines(obj)), None)
            view = {
                "revision": line.bundle_revision if line else None,
                "components": list(obj.bundle_parts or []),
                "changed": False,
            }
        else:
            from apps.inventory.services.bundle_assembly import BundleDocumentError, plan

            line = next(iter(self._lines(obj)), None)
            if line is None:
                return None
            try:
                planned = plan(obj.tenant, line.product_variant, line.quantity)
            except BundleDocumentError as exc:
                view = {"revision": line.bundle_revision, "components": [], "error": str(exc), "changed": False}
            else:
                view = {
                    **planned,
                    # The person wrote the draft against an older recipe: completing it is
                    # refused until they have looked at what moves now.
                    "changed": line.bundle_revision is not None and line.bundle_revision != planned["revision"],
                }
        obj._bundle_view = view
        return view

    def get_bundle(self, obj) -> dict | None:
        view = self._bundle(obj)
        if view is None:
            return None
        return {**view, "components": [
            {key: value for key, value in row.items() if key != "cost"} for row in view["components"]
        ]}

    def get_bundle_cost(self, obj) -> list | None:
        view = self._bundle(obj)
        if view is None:
            return None
        return [
            {"variant": row["variant"], "cost": row.get("cost")}
            for row in view["components"]
            if "cost" in row
        ]


class StocktakeLineSerializer(SensitiveCostSerializerMixin, serializers.ModelSerializer):
    """One counted product. ``expected_quantity`` is what the system held when it was
    counted; ``stock_quantity`` and ``stock_changed`` (drafts) show whether it moved
    since. Without ``inventory.view_stock`` the view drops every expected figure, so
    a counter sees only what was counted (a blind count)."""

    cost_fields = ("cost_price", "difference_cost")
    stock_fields = (
        "expected_quantity",
        "difference",
        "difference_sale",
        "difference_cost",
        "stock_quantity",
        "stock_changed",
    )
    product_name = serializers.CharField(source="product_variant.product.name", read_only=True)
    variant_name = serializers.CharField(source="product_variant.name", read_only=True)
    sku = serializers.CharField(source="product_variant.sku", read_only=True)
    barcode = serializers.CharField(source="product_variant.barcode", read_only=True, allow_null=True)
    unit = serializers.CharField(source="product_variant.unit", read_only=True)
    currency = serializers.CharField(source="product_variant.currency", read_only=True)
    category_name = serializers.CharField(source="product_variant.product.category.name", read_only=True)
    sale_price = serializers.DecimalField(
        source="product_variant.price_recommended", max_digits=12, decimal_places=2, read_only=True
    )
    difference = serializers.SerializerMethodField()
    difference_sale = serializers.SerializerMethodField()
    cost_price = serializers.SerializerMethodField()
    difference_cost = serializers.SerializerMethodField()
    counted_by_name = serializers.SerializerMethodField()
    stock_quantity = serializers.SerializerMethodField()
    stock_changed = serializers.SerializerMethodField()

    class Meta:
        model = WarehouseDocumentLine
        fields = [
            "id",
            "position",
            "product_variant",
            "product_name",
            "variant_name",
            "sku",
            "barcode",
            "unit",
            "currency",
            "category_name",
            "quantity",
            "expected_quantity",
            "difference",
            "sale_price",
            "difference_sale",
            "cost_price",
            "difference_cost",
            "note",
            "counted_by",
            "counted_by_name",
            "counted_at",
            "movement",
            "stock_quantity",
            "stock_changed",
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if self.context.get("blind"):
            for field in self.stock_fields:
                data.pop(field, None)
        return data

    def _unit_cost(self, obj):
        if obj.cost_price is not None:
            return obj.cost_price
        if obj.document.status != WarehouseDocument.STATUS_DRAFT:
            return None
        return (self.context.get("stock_costs") or {}).get(obj.product_variant_id)

    def get_difference(self, obj) -> str:
        return str(obj.quantity - obj.expected_quantity)

    def get_difference_sale(self, obj) -> str:
        difference = obj.quantity - obj.expected_quantity
        value = line_cost(abs(difference), obj.product_variant.price_recommended)
        return str(-value if difference < 0 else value)

    def get_cost_price(self, obj) -> str | None:
        cost = self._unit_cost(obj)
        return None if cost is None else str(cost)

    def get_difference_cost(self, obj) -> str | None:
        cost = self._unit_cost(obj)
        if cost is None:
            return None
        difference = obj.quantity - obj.expected_quantity
        value = line_cost(abs(difference), cost)
        return str(-value if difference < 0 else value)

    def get_counted_by_name(self, obj) -> str:
        return _user_name(obj.counted_by, obj, "counted_at")

    def get_stock_quantity(self, obj) -> str | None:
        quantities = self.context.get("stock_quantities")
        if quantities is None:
            return None
        return str(quantities.get(obj.product_variant_id, Decimal("0.000")))

    def get_stock_changed(self, obj) -> bool:
        quantities = self.context.get("stock_quantities")
        if quantities is None:
            return False
        return quantities.get(obj.product_variant_id, Decimal("0")) != obj.expected_quantity


class StocktakeCountInputSerializer(InventoryIdempotencyInputSerializer):
    """One count: a product by id or by its barcode, and ``add`` (a scan adds to the
    count) or ``set`` (the count is replaced)."""

    product_variant_id = serializers.IntegerField(required=False, min_value=1)
    barcode = serializers.CharField(required=False, max_length=64, allow_blank=False)
    quantity = serializers.DecimalField(
        max_digits=11,
        decimal_places=3,
        min_value=Decimal("0"),
        max_value=MAX_COUNT,
        error_messages={
            "invalid": "Miqdor son bo‘lsin.",
            "max_decimal_places": "Miqdorda ko‘pi bilan 3 ta kasr xonasi bo‘lsin.",
            "min_value": "Miqdor manfiy bo‘lmaydi.",
            "max_value": "Miqdor juda katta.",
        },
    )
    mode = serializers.ChoiceField(choices=[("add", "add"), ("set", "set")], default="set")
    note = serializers.CharField(required=False, allow_blank=True, max_length=255)

    def validate(self, attrs):
        if bool(attrs.get("product_variant_id")) == bool(attrs.get("barcode")):
            raise serializers.ValidationError({"product_variant_id": "Tovarni id yoki shtrix-kod bilan ko‘rsating."})
        return attrs


class StocktakeImportSerializer(serializers.Serializer):
    file = serializers.FileField()
    mode = serializers.ChoiceField(choices=[("add", "add"), ("set", "set")], default="set")


class OpenStocktakeSerializer(serializers.ModelSerializer):
    """A draft stocktake as a counter sees it in the list of open counts."""

    display_number = serializers.CharField(read_only=True)
    scope_label = serializers.SerializerMethodField()
    lines_count = serializers.IntegerField(read_only=True)
    created_by_name = serializers.SerializerMethodField()
    # While the background worker completes it, nobody can count into it.
    completion_pending = serializers.BooleanField(read_only=True)

    class Meta:
        model = WarehouseDocument
        fields = [
            "id",
            "number",
            "display_number",
            "note",
            "scope_label",
            "lines_count",
            "completion_pending",
            "created_by_name",
            "created_at",
            "updated_at",
        ]
        read_only_fields = fields

    def get_scope_label(self, obj) -> str:
        if obj.scope_category_id:
            return f"Kategoriya: {obj.scope_category.name}"
        if obj.scope_supplier_id:
            return "Bitta ta’minotchi tovarlari"
        return "Barcha tovarlar"

    def get_created_by_name(self, obj) -> str:
        return _user_name(obj.created_by, obj, "created_at")
