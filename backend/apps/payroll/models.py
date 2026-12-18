"""Staff pay (2026-12-18): pay terms, the monthly payroll sheet and each person's pay ledger.

These are cloud records only; none of them reach the desktop replica. A cash payout from
the till is also a ``CashExpense`` (category "Ish haqi"), and that row is what the till, the
Z-report and the desktop see.

Money follows one rule, the way the supplier ledger does: ``PayrollEntry`` rows are signed
and never edited. A positive row raises what the shop owes the person (the month's pay, a
bonus), a negative row lowers it (a fine, an advance, a payout). A balance is the plain sum.
Every row names the payroll month it belongs to, so a month's sheet and the balance carried
into the next month can always be rebuilt from the rows.
"""
from decimal import Decimal

from django.db import models
from django.utils import timezone

from apps.core.models import BaseModel

CURRENCY_CHOICES = [("UZS", "UZS"), ("USD", "USD")]
ZERO = Decimal("0")


class PayTerm(BaseModel):
    """How one employee is paid from ``starts_on`` until their next term starts.

    Any mix of three parts: a fixed monthly sum (split by the calendar days the term covers
    in a month), a daily rate (times the days worked) and a percent of the person's own sales
    or of the gross profit on them. A term whose parts are all zero stops pay from its date.
    """

    BASE_SALES = "sales"
    BASE_PROFIT = "profit"
    BASE_CHOICES = [(BASE_SALES, "Savdodan"), (BASE_PROFIT, "Yalpi foydadan")]

    employee = models.ForeignKey("accounts.Employee", on_delete=models.PROTECT, related_name="pay_terms")
    starts_on = models.DateField()
    currency = models.CharField(max_length=3, choices=CURRENCY_CHOICES, default="UZS")
    monthly_amount = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    daily_rate = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    percent = models.DecimalField(max_digits=5, decimal_places=2, default=ZERO)
    percent_base = models.CharField(max_length=8, choices=BASE_CHOICES, default=BASE_SALES)
    note = models.CharField(max_length=500, blank=True)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="created_pay_terms")

    class Meta:
        verbose_name = "oylik sharti"
        ordering = ["employee_id", "starts_on", "pk"]
        constraints = [
            models.UniqueConstraint(fields=["employee", "starts_on"], name="pay_term_one_per_day"),
            models.CheckConstraint(
                condition=models.Q(monthly_amount__gte=0, daily_rate__gte=0, percent__gte=0, percent__lte=100),
                name="pay_term_parts_valid",
            ),
        ]

    @property
    def pays_nothing(self):
        return not (self.monthly_amount or self.daily_rate or self.percent)

    def __str__(self):
        return f"{self.employee_id} {self.starts_on} {self.monthly_amount}/{self.daily_rate}/{self.percent}%"


class PayrollMonth(BaseModel):
    """One shop's payroll for one calendar month. A month without a row is open.

    Closing writes each person's pay for the month into the ledger and keeps how it was
    counted (``PayrollLine``); a closed month takes no more bonuses or fines. Only the
    latest closed month can be opened again, and that writes the reversal rows.
    """

    STATUS_OPEN = "open"
    STATUS_CLOSED = "closed"
    STATUS_CHOICES = [(STATUS_OPEN, "Ochiq"), (STATUS_CLOSED, "Yopilgan")]

    month = models.DateField(help_text="The first day of the month.")
    status = models.CharField(max_length=8, choices=STATUS_CHOICES, default=STATUS_OPEN)
    closed_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.ForeignKey(
        "accounts.User", on_delete=models.PROTECT, null=True, blank=True, related_name="closed_payroll_months"
    )

    class Meta:
        verbose_name = "oylik varaqasi"
        ordering = ["-month"]
        constraints = [models.UniqueConstraint(fields=["tenant", "month"], name="payroll_month_once")]

    def __str__(self):
        return f"{self.tenant_id} {self.month:%Y-%m} {self.status}"


class PayrollWorkedDays(BaseModel):
    """Days worked in a month, typed in by a manager in place of the counted ones."""

    employee = models.ForeignKey("accounts.Employee", on_delete=models.PROTECT, related_name="payroll_worked_days")
    month = models.DateField()
    days = models.PositiveSmallIntegerField()
    note = models.CharField(max_length=500, blank=True)
    set_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="set_payroll_worked_days")

    class Meta:
        verbose_name = "ishlagan kunlar"
        constraints = [
            models.UniqueConstraint(fields=["employee", "month"], name="payroll_worked_days_once"),
            models.CheckConstraint(condition=models.Q(days__lte=31), name="payroll_worked_days_in_month"),
        ]


class PayrollLine(BaseModel):
    """How one person's pay for a closed month was counted (kept as it was at closing)."""

    payroll = models.ForeignKey(PayrollMonth, on_delete=models.CASCADE, related_name="lines")
    employee = models.ForeignKey("accounts.Employee", on_delete=models.PROTECT, related_name="payroll_lines")
    currency = models.CharField(max_length=3, choices=CURRENCY_CHOICES)
    calendar_days = models.PositiveSmallIntegerField()
    covered_days = models.PositiveSmallIntegerField(default=0)
    worked_days = models.PositiveSmallIntegerField(default=0)
    worked_days_typed = models.BooleanField(default=False)
    monthly_part = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    daily_part = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    percent_base_amount = models.DecimalField(max_digits=16, decimal_places=2, default=ZERO)
    percent_part = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    accrued = models.DecimalField(max_digits=14, decimal_places=2, default=ZERO)
    terms = models.JSONField(default=list)

    class Meta:
        verbose_name = "oylik varaqasi qatori"
        ordering = ["payroll_id", "employee_id"]
        constraints = [
            models.UniqueConstraint(fields=["payroll", "employee", "currency"], name="payroll_line_once"),
        ]


class PayrollEntry(BaseModel):
    """One signed change of what the shop owes one person, in one currency (see module doc)."""

    KIND_ACCRUAL = "accrual"
    KIND_BONUS = "bonus"
    KIND_FINE = "fine"
    KIND_ADVANCE = "advance"
    KIND_PAYOUT = "payout"
    KIND_OPENING = "opening"
    KIND_CORRECTION = "correction"
    KIND_CHOICES = [
        (KIND_ACCRUAL, "Oylik hisoblandi"),
        (KIND_BONUS, "Bonus"),
        (KIND_FINE, "Jarima / ushlab qolish"),
        (KIND_ADVANCE, "Avans"),
        (KIND_PAYOUT, "Oylik to‘landi"),
        (KIND_OPENING, "Boshlang‘ich qoldiq"),
        (KIND_CORRECTION, "Tuzatish"),
    ]
    PAID_KINDS = (KIND_ADVANCE, KIND_PAYOUT)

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

    employee = models.ForeignKey("accounts.Employee", on_delete=models.PROTECT, related_name="pay_entries")
    month = models.DateField(help_text="The payroll month the row belongs to (its first day).")
    kind = models.CharField(max_length=12, choices=KIND_CHOICES)
    currency = models.CharField(max_length=3, choices=CURRENCY_CHOICES)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    method = models.CharField(max_length=8, choices=METHOD_CHOICES, blank=True)
    cash_expense = models.OneToOneField(
        "cashbox.CashExpense", null=True, blank=True, on_delete=models.PROTECT, related_name="payroll_payment"
    )
    note = models.TextField(blank=True)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="payroll_entries")
    occurred_at = models.DateTimeField(default=timezone.now)
    # A form's one-time key: a retried request finds the row it already wrote.
    request_key = models.UUIDField(null=True, blank=True)

    class Meta:
        verbose_name = "oylik yozuvi"
        ordering = ["month", "occurred_at", "pk"]
        constraints = [
            models.CheckConstraint(condition=~models.Q(amount=0), name="payroll_entry_amount_not_zero"),
            models.UniqueConstraint(
                fields=["tenant", "request_key"], condition=models.Q(request_key__isnull=False),
                name="payroll_entry_request_once",
            ),
        ]
        indexes = [
            models.Index(fields=["tenant", "employee", "month"], name="payroll_entry_month_idx"),
            models.Index(fields=["tenant", "occurred_at"], name="payroll_entry_time_idx"),
        ]

    def __str__(self):
        return f"{self.employee_id} {self.month:%Y-%m} {self.kind} {self.amount} {self.currency}"
