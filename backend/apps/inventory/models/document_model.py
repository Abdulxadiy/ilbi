from django.db import models

from apps.core.models import BaseModel


class WarehouseDocument(BaseModel):
    """A numbered, multi-line warehouse document: intake, supplier return or write-off.

    A draft changes no stock. Completing it writes one ordinary stock movement per
    line through ``StockService`` in a single transaction, so batches, costs, the
    whole-piece rule and the never-negative balance stay exactly as for single
    operations. A completed document is never edited or reversed; a mistake is
    corrected with a new document. Documents are cloud records: the desktop app
    opens them online, and only the stock movements they create are replicated.
    """

    KIND_INTAKE = "intake"
    KIND_SUPPLIER_RETURN = "supplier_return"
    KIND_WRITE_OFF = "write_off"
    KIND_CHOICES = [
        (KIND_INTAKE, "Kirim"),
        (KIND_SUPPLIER_RETURN, "Ta’minotchiga qaytarish"),
        (KIND_WRITE_OFF, "Hisobdan chiqarish"),
    ]
    NUMBER_PREFIX = {KIND_INTAKE: "KR", KIND_SUPPLIER_RETURN: "QT", KIND_WRITE_OFF: "HC"}

    STATUS_DRAFT = "draft"
    STATUS_COMPLETED = "completed"
    STATUS_CANCELLED = "cancelled"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Qoralama"),
        (STATUS_COMPLETED, "Yakunlangan"),
        (STATUS_CANCELLED, "Bekor qilingan"),
    ]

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
    note = models.TextField(blank=True)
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
    quantity = models.DecimalField(max_digits=14, decimal_places=3)
    # Intake: the purchase price. Return and write-off: the value of the goods
    # that left, from their batches, filled in when the document is completed.
    cost_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    batch_code = models.CharField(max_length=80, blank=True)
    expires_on = models.DateField(null=True, blank=True)
    batch = models.ForeignKey("inventory.StockBatch", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=20, choices=REASON_CHOICES, blank=True)
    note = models.CharField(max_length=255, blank=True)
    movement = models.OneToOneField(
        "inventory.StockMovement", null=True, blank=True, on_delete=models.PROTECT, related_name="document_line"
    )

    class Meta:
        ordering = ["position", "pk"]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity__gt=0), name="warehouse_document_line_quantity_positive"
            ),
        ]
