from datetime import timedelta

from django.db import models
from django.utils import timezone

from apps.core.models import BaseModel

# A queued stocktake completion that has not finished by then is treated as lost
# (longer than the worker's 30-minute task limit), so the document can be retried.
STALE_COMPLETION = timedelta(minutes=35)


class WarehouseDocument(BaseModel):
    """A numbered, multi-line warehouse document: intake, supplier return, write-off,
    stocktake, or a bundle assembled or taken apart.

    A draft changes no stock. Completing it writes one ordinary stock movement per
    line through ``StockService`` in a single transaction, so batches, costs, the
    whole-piece rule and the never-negative balance stay exactly as for single
    operations. A completed document is never edited or reversed; a mistake is
    corrected with a new document. Documents are cloud records: the desktop app
    opens them online, and only the stock movements they create are replicated.

    A bundle document (F-12) has one line: the bundle and how many are made or taken
    apart. What moves with it comes from the bundle's recipe, whose revision the line
    stores so a changed recipe cannot be completed unseen, and ``bundle_parts`` keeps
    what actually moved. The bundle's stock carries the value of the components that
    went into it, so assembling and taking apart leave the shop's inventory worth the
    same; only the line (the bundle itself) carries that value, so a document's total
    is the value that moved and not twice it.

    A stocktake ("inventarizatsiya") is counted line by line, possibly by several
    people at once. Each line keeps what was counted and what the system held at
    that moment; completing it writes one correction per line whose count differs,
    so sales made after a line was counted are kept.
    """

    KIND_INTAKE = "intake"
    KIND_SUPPLIER_RETURN = "supplier_return"
    KIND_WRITE_OFF = "write_off"
    KIND_STOCKTAKE = "stocktake"
    KIND_ASSEMBLE = "assemble"
    KIND_DISASSEMBLE = "disassemble"
    KIND_CHOICES = [
        (KIND_INTAKE, "Kirim"),
        (KIND_SUPPLIER_RETURN, "Ta’minotchiga qaytarish"),
        (KIND_WRITE_OFF, "Hisobdan chiqarish"),
        (KIND_STOCKTAKE, "Inventarizatsiya"),
        (KIND_ASSEMBLE, "To‘plam yig‘ish"),
        (KIND_DISASSEMBLE, "To‘plamni ajratish"),
    ]
    # F-12: a bundle document's lines name the bundle, and its recipe says what moves with it.
    BUNDLE_KINDS = (KIND_ASSEMBLE, KIND_DISASSEMBLE)
    NUMBER_PREFIX = {
        KIND_INTAKE: "KR", KIND_SUPPLIER_RETURN: "QT", KIND_WRITE_OFF: "HC", KIND_STOCKTAKE: "IN",
        KIND_ASSEMBLE: "TY", KIND_DISASSEMBLE: "TA",
    }

    STATUS_DRAFT = "draft"
    STATUS_COMPLETED = "completed"
    STATUS_CANCELLED = "cancelled"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Qoralama"),
        (STATUS_COMPLETED, "Yakunlangan"),
        (STATUS_CANCELLED, "Bekor qilingan"),
    ]

    # How an intake was taken from its supplier. Empty: nobody chose; such an intake counts as credit.
    TERMS_CREDIT = "credit"
    TERMS_PAID = "paid"
    TERMS_PARTIAL = "partial"
    TERMS_CHOICES = [
        (TERMS_CREDIT, "Nasiyaga"),
        (TERMS_PAID, "Naqdga"),
        (TERMS_PARTIAL, "Qisman to‘lab"),
    ]
    PAID_NOW_TERMS = (TERMS_PAID, TERMS_PARTIAL)

    kind = models.CharField(max_length=20, choices=KIND_CHOICES)
    number = models.PositiveIntegerField()
    status = models.CharField(max_length=12, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    supplier = models.ForeignKey(
        "inventory.Supplier", null=True, blank=True, on_delete=models.PROTECT, related_name="documents"
    )
    # The supplier's name as it stood when the document was completed.
    supplier_name = models.CharField(max_length=255, blank=True)
    invoice_number = models.CharField(max_length=64, blank=True)
    invoice_date = models.DateField(null=True, blank=True)
    # When an intake is to be paid for ("to‘lov muddati"); shown as overdue after it.
    payment_due_on = models.DateField(null=True, blank=True)
    # Intake with a supplier: on credit, paid at once, or part paid. Completing the document
    # writes the payment (``SupplierLedgerService.pay``) in the same transaction as the goods.
    payment_terms = models.CharField(max_length=8, choices=TERMS_CHOICES, blank=True)
    # How the money paid at once went out (``SupplierLedgerEntry.METHOD_CHOICES``).
    payment_method = models.CharField(max_length=8, blank=True)
    # "Qisman to‘lab" only: how much was paid at once. "Naqdga" always pays the whole value.
    paid_now_amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    paid_now_currency = models.CharField(max_length=3, blank=True)
    note = models.TextField(blank=True)
    # A stocktake may cover one category (with its subcategories) or the goods still
    # held from one supplier; that part decides what counts as "not counted yet".
    scope_category = models.ForeignKey(
        "catalog.Category", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    scope_supplier = models.ForeignKey(
        "inventory.Supplier", null=True, blank=True, on_delete=models.PROTECT, related_name="stocktakes"
    )
    created_by = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, related_name="created_warehouse_documents"
    )
    completed_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="completed_warehouse_documents"
    )
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="cancelled_warehouse_documents"
    )
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancel_reason = models.TextField(blank=True)
    # A large stocktake is completed by a background worker: this marks the queued
    # completion (nothing else may change the draft meanwhile), and the error says
    # why the last one failed.
    completion_started_at = models.DateTimeField(null=True, blank=True)
    completion_error = models.TextField(blank=True)
    # Bundle documents only (F-12): what the assembly consumed, or what the disassembly
    # produced, as it stood when the document was completed — name, quantity and value per
    # component. A later change to the recipe never rewrites a completed document.
    bundle_parts = models.JSONField(default=list, blank=True)

    class Meta:
        ordering = ["-created_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["tenant", "kind", "number"], name="warehouse_document_number_per_kind"),
            models.CheckConstraint(condition=models.Q(number__gte=1), name="warehouse_document_number_positive"),
        ]
        indexes = [
            models.Index(fields=["tenant", "kind", "status", "created_at"], name="warehouse_doc_list_idx"),
        ]

    @property
    def completion_pending(self) -> bool:
        started = self.completion_started_at
        return (
            self.status == self.STATUS_DRAFT
            and started is not None
            and timezone.now() - started < STALE_COMPLETION
        )

    @property
    def display_number(self) -> str:
        return f"{self.NUMBER_PREFIX.get(self.kind, 'HJ')}-{self.number:05d}"

    def __str__(self):
        return self.display_number


class WarehouseDocumentLine(models.Model):
    REASON_DAMAGED = "damaged"
    REASON_EXPIRED = "expired"
    REASON_LOST = "lost"
    REASON_INTERNAL_USE = "internal_use"
    REASON_OTHER = "other"
    REASON_CHOICES = [
        (REASON_DAMAGED, "Buzilgan, singan"),
        (REASON_EXPIRED, "Muddati o‘tgan"),
        (REASON_LOST, "Yo‘qolgan"),
        (REASON_INTERNAL_USE, "Do‘kon ehtiyoji"),
        (REASON_OTHER, "Boshqa"),
    ]

    document = models.ForeignKey(WarehouseDocument, on_delete=models.CASCADE, related_name="lines")
    position = models.PositiveIntegerField()
    product_variant = models.ForeignKey("catalog.ProductVariant", on_delete=models.PROTECT, related_name="+")
    # Stocktake: the counted quantity, which may be zero. Other kinds: what moves.
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    # Stocktake only: the system's quantity when the line was last counted.
    expected_quantity = models.DecimalField(max_digits=14, decimal_places=3, null=True, blank=True)
    counted_by = models.ForeignKey("accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    counted_at = models.DateTimeField(null=True, blank=True)
    # Intake: the purchase price. Return and write-off: the value of the goods
    # that left, from their batches, filled in when the document is completed.
    # Stocktake: the unit value of the difference, also filled in on completion.
    cost_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    batch_code = models.CharField(max_length=80, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    batch = models.ForeignKey("inventory.StockBatch", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=20, choices=REASON_CHOICES, blank=True)
    note = models.CharField(max_length=255, blank=True)
    # Bundle documents only (F-12): the recipe revision this line was written against.
    # Completing is refused when the recipe has changed since, so a document never moves
    # something the person who wrote it did not see.
    bundle_revision = models.PositiveIntegerField(null=True, blank=True)
    # Intake only: the sale prices the product gets when the document is completed (F-13).
    # Empty keeps that price as it is.
    new_price_partner = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    new_price_min = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    new_price_recommended = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    movement = models.OneToOneField(
        "inventory.StockMovement", null=True, blank=True, on_delete=models.PROTECT, related_name="document_line"
    )

    class Meta:
        ordering = ["position", "pk"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0) | models.Q(expected_quantity__isnull=False, quantity__gte=0),
                name="warehouse_document_line_quantity_valid",
            ),
            models.CheckConstraint(
                condition=models.Q(expected_quantity__isnull=True) | models.Q(expected_quantity__gte=0),
                name="warehouse_document_line_expected_nonnegative",
            ),
            models.UniqueConstraint(
                fields=["document", "product_variant"],
                condition=models.Q(expected_quantity__isnull=False),
                name="stocktake_line_one_per_variant",
            ),
        ]

    @property
    def difference(self):
        """Stocktake: counted minus expected (negative is a shortage)."""
        if self.expected_quantity is None:
            return None
        return self.quantity - self.expected_quantity
