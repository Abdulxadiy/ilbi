from django.db import models
from django.db.models.functions import Lower
from django.utils import timezone

from apps.core.models import BaseModel


class Supplier(BaseModel):
    """A supplier card in the shop's own directory.

    Older stock rows keep the supplier as plain text (``StockBatch.supplier``,
    ``StockMovement.supplier``). A document that names a card still writes the
    card's name into those fields, so every existing filter and report keeps
    working. The card is a cloud record: it is not part of the desktop replica.
    """

    name = models.CharField(max_length=255)
    phone_number = models.CharField(max_length=32, blank=True)
    director_phone = models.CharField(max_length=32, blank=True)
    accountant_phone = models.CharField(max_length=32, blank=True)
    tax_id = models.CharField(max_length=14, blank=True)
    legal_name = models.CharField(max_length=255, blank=True)
    legal_address = models.CharField(max_length=500, blank=True)
    note = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    created_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="created_suppliers"
    )

    class Meta:
        ordering = ["name", "pk"]
        constraints = [
            models.UniqueConstraint("tenant", Lower("name"), name="supplier_name_unique_per_tenant"),
        ]
        indexes = [models.Index(fields=["tenant", "is_active", "name"], name="supplier_active_name_idx")]

    def __str__(self):
        return self.name


class SupplierLedgerEntry(BaseModel):
    """One change of what the shop owes a supplier, in one currency.

    ``amount`` is signed: positive means the shop owes more (goods received, money
    the supplier gave back), negative means it owes less (goods returned, money
    paid). The balance is the plain sum, so it can always be rebuilt from these
    rows. Rows are never edited or deleted; a mistake is put right with a
    correction row. Like the card, the ledger is a cloud record; a cash payment's
    ``CashExpense`` (or a refund's ``CashIncome``) is what reaches the desktop.
    """

    KIND_INTAKE = "intake"
    KIND_RETURN = "return"
    KIND_PAYMENT = "payment"
    KIND_REFUND = "refund"
    KIND_OPENING = "opening"
    KIND_CORRECTION = "correction"
    KIND_CHOICES = [
        (KIND_INTAKE, "Kirim hujjati"),
        (KIND_RETURN, "Ta’minotchiga qaytarish"),
        (KIND_PAYMENT, "Ta’minotchiga to‘lov"),
        (KIND_REFUND, "Ta’minotchi pul qaytardi"),
        (KIND_OPENING, "Boshlang‘ich qoldiq"),
        (KIND_CORRECTION, "Tuzatish"),
    ]
    DOCUMENT_KINDS = (KIND_INTAKE, KIND_RETURN)

    METHOD_CASH = "cash"
    METHOD_CARD = "card"
    METHOD_BANK = "bank"
    METHOD_OTHER = "other"
    METHOD_CHOICES = [
        (METHOD_CASH, "Kassadan naqd"),
        (METHOD_CARD, "Karta"),
        (METHOD_BANK, "Bank o‘tkazmasi"),
        (METHOD_OTHER, "Boshqa"),
    ]

    CURRENCY_CHOICES = [("UZS", "UZS"), ("USD", "USD")]

    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="ledger")
    kind = models.CharField(max_length=12, choices=KIND_CHOICES)
    currency = models.CharField(max_length=3, choices=CURRENCY_CHOICES)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    method = models.CharField(max_length=8, choices=METHOD_CHOICES, blank=True)
    document = models.ForeignKey(
        "inventory.WarehouseDocument", null=True, blank=True, on_delete=models.PROTECT, related_name="ledger_entries"
    )
    cash_expense = models.OneToOneField(
        "cashbox.CashExpense", null=True, blank=True, on_delete=models.PROTECT, related_name="supplier_payment"
    )
    cash_income = models.OneToOneField(
        "cashbox.CashIncome", null=True, blank=True, on_delete=models.PROTECT, related_name="supplier_refund"
    )
    note = models.TextField(blank=True)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="supplier_ledger_entries")
    occurred_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["occurred_at", "pk"]
        constraints = [
            models.CheckConstraint(condition=~models.Q(amount=0), name="supplier_ledger_amount_not_zero"),
            # A completed document is counted once per currency, even if completion is replayed.
            models.UniqueConstraint(
                fields=["document", "currency"],
                condition=models.Q(kind__in=["intake", "return"]),
                name="supplier_ledger_one_row_per_document_currency",
            ),
        ]
        indexes = [models.Index(fields=["tenant", "supplier", "occurred_at"], name="supplier_ledger_idx")]

    def __str__(self):
        return f"{self.supplier} {self.amount} {self.currency}"
