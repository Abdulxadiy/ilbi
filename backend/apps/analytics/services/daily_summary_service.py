"""Day-by-day summary report (part of F-27): one row per shop day, in one currency.

Every column is summed by the database in groups per day, so the rows read here grow with
the days asked for, not with the sales in them. Sales follow the dashboard's recognition
rule (``apps.sales.quantities``): a returned line stops counting on the day it was sold, and
a B2B transfer counts what the partner accepted.
"""

from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.db.models import Count, F, Sum, Value
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone

from apps.cashbox.models import CashExpense
from apps.inventory.models import BatchAllocation, StockMovement, SupplierLedgerEntry
from apps.sales import payments
from apps.sales.discounts import item_discount_amount
from apps.sales.promotions import item_promotion_amount
from apps.sales.models import DebtPayment, Sale, SaleItem
from apps.sales.quantities import effective_quantity_expression

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
MAX_DAYS = 366
CURRENCIES = ("UZS", "USD")
# The dashboard's sales in scope: everything but fully voided sales and refused B2B transfers.
SALE_STATUSES = (
    Sale.STATUS_COMPLETED,
    Sale.STATUS_PARTIALLY_VOIDED,
    Sale.STATUS_B2B_ACCEPTED,
    Sale.STATUS_B2B_PARTIALLY_ACCEPTED,
    Sale.STATUS_B2B_PENDING,
    Sale.STATUS_B2B_RETURN_PENDING,
)
MONEY_COLUMNS = (
    "intake", "supplier_returns", "supplier_paid", "sales", "returned", "cash", "card", "debt", "bonus",
    "debt_collected", "discount", "promotion", "gross_profit", "expenses", "salaries", "write_offs",
    "net_profit",
)
# Column labels in the order a shop reads a day (also the Excel headers).
LABELS = {
    "date": "Sana",
    "intake": "Kirim (tannarx)",
    "supplier_returns": "Ta’minotchiga qaytarildi (tannarx)",
    "supplier_paid": "Ta’minotchiga to‘landi",
    "receipts": "Cheklar",
    "sales": "Savdo",
    "returned": "Qaytarildi",
    "cash": "Naqd",
    "card": "Karta",
    "debt": "Nasiya",
    "bonus": "Bonus bilan",
    "debt_collected": "Qaytgan qarz",
    "discount": "Chegirma",
    "promotion": "Aksiya",
    "gross_profit": "Yalpi foyda",
    "expenses": "Xarajat",
    "salaries": "Ish haqi to‘landi",
    "write_offs": "Hisobdan chiqarildi (tannarx)",
    "net_profit": "Sof foyda",
}
NOTES = [
    ("Savdo", "Kun ichidagi cheklar summasi, keyin qaytarilgan tovarlarsiz. Bosh sahifadagi savdo bilan bir xil hisoblanadi."),
    ("Qaytarildi", "Shu kuni sotilib, keyin qaytarilgan (bekor qilingan) tovarlar summasi. Savdo + Qaytarildi = kun ichida sotilgan."),
    ("Naqd, Karta, Nasiya, Bonus bilan", "Savdoning to‘lov turlari bo‘yicha bo‘linishi; to‘rtta ustun savdoga teng."),
    ("Bonus bilan", "Cheklarning mijoz bonus ballari bilan to‘langan qismi. Tovar sotilgan, lekin bu pul kassaga tushmagan."),
    ("Qaytgan qarz", "Mijozlar shu kuni to‘lagan nasiya (tuzatishlarsiz)."),
    ("Chegirma", "Shu kuni sotilgan tovarlarga kassada berilgan chegirma, keyin qaytarilganlari ayirilgan. Savdo va foyda allaqachon chegirmadan keyingi summada: chegirma ulardan yana ayirilmaydi."),
    ("Aksiya", "Shu kuni aksiyalar (sovg‘a tovar, foizli aksiya) tushirgan summa, keyin qaytarilganlari ayirilgan. U ham savdo va foydadan allaqachon ayirilgan."),
    ("Yalpi foyda", "Savdo summasidan (QQSsiz) sotilgan tovarlar tannarxi ayirilgan."),
    ("Xarajat", "Kassa chiqimlari. Ta’minotchiga to‘lovlar bu yerga kirmaydi: ular alohida ustunda."),
    ("Ish haqi to‘landi", "Xodimlarga shu kuni berilgan avans va oyliklar, qaysi usulda berilganidan qat’i nazar."),
    ("Hisobdan chiqarildi", "Buzilgan, muddati o‘tgan tovarlar tannarxi. Inventarizatsiya farqlari kirmaydi."),
    ("Sof foyda", "Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi."),
    ("Kirim va qaytarish", "Omborga kelgan va ta’minotchiga qaytarilgan tovarlar tannarxi (do‘konlararo transferlarsiz)."),
    ("Ta’minotchiga to‘landi", "Ta’minotchilarga to‘langan pul, ular qaytargan pul ayirilgan."),
]
OUTGOING_COLUMNS = {
    StockMovement.TYPE_ISROFGARCHILIK: "write_offs",
    StockMovement.TYPE_YETKAZIB_BERUVCHIGA_QAYTARISH: "supplier_returns",
}


class DailySummaryError(Exception):
    pass


def _parse_day(value: str) -> date:
    return datetime.strptime(value, "%Y-%m-%d").date()


def parse_period(date_from: str | None, date_to: str | None) -> tuple[date, date]:
    """The asked days; by default this month up to today. At most MAX_DAYS days."""
    try:
        end = _parse_day(date_to) if date_to else timezone.localdate()
        start = _parse_day(date_from) if date_from else end.replace(day=1)
    except ValueError:
        raise DailySummaryError("Sana YYYY-MM-DD shaklida bo‘lishi kerak.") from None
    if start.year < 2000 or end.year > 2100:
        raise DailySummaryError("Sana 2000–2100 yillar oralig‘ida bo‘lishi kerak.")
    if start > end:
        raise DailySummaryError("Boshlanish sanasi tugash sanasidan keyin bo‘lmasin.")
    if (end - start).days + 1 > MAX_DAYS:
        raise DailySummaryError(f"Hisobot oralig‘i ko‘pi bilan {MAX_DAYS} kun bo‘lishi mumkin.")
    return start, end


def _local_day(field):
    return TruncDate(field, tzinfo=timezone.get_current_timezone())


def period_bounds(start: date, end: date):
    """The first and the last moment of the asked shop days."""
    return (
        timezone.make_aware(datetime.combine(start, time.min)),
        timezone.make_aware(datetime.combine(end, time.max)),
    )


# The counting rules below are shared with the period report, so its breakdowns add up to the
# same totals as this report and the dashboard.
def counted_receipts(tenant, currency, since, until):
    """Receipts in scope, by the dashboard's rule."""
    return Sale.objects.filter(
        tenant=tenant, currency=currency, status__in=SALE_STATUSES, created_at__range=(since, until)
    ).order_by()


def counted_lines(tenant, currency, since, until):
    """Sale lines that still count, each with ``active_quantity``: what stayed sold."""
    return (
        SaleItem.objects.filter(
            sale__tenant=tenant, sale__currency=currency, sale__status__in=SALE_STATUSES,
            sale__created_at__range=(since, until),
        )
        .annotate(active_quantity=effective_quantity_expression())
        .filter(active_quantity__gt=0)
        .order_by()
    )


# Multiply before dividing, as the dashboard does, so a share of a line stays exact.
def line_sales():
    return F("active_quantity") * F("total_price") / F("quantity")


def line_cost():
    return F("active_quantity") * F("cost_price")


def line_profit():
    return F("active_quantity") * Coalesce("net_amount", "total_price") / F("quantity") - line_cost()


def paid_by_kind(sales):
    """``{"cash": Sum, "card": Sum, "debt": Sum, "bonus": Sum}`` of ``sales`` by how it was
    paid; a mixed receipt (F-04) is shared by what is left of its parts, bonus points
    (F-10) included, so the four add up to the day's sales."""
    return {kind: Sum(payments.paid_share(kind, sales, prefix="sale__")) for kind in payments.PART_KINDS}


def line_discount():
    """What came off at the till (F-03), for the goods that stayed sold."""
    return F("active_quantity") * Coalesce(item_discount_amount(), Value(ZERO)) / F("quantity")


def line_promotion():
    """What promotions took off a line, for the goods that stayed sold."""
    return F("active_quantity") * Coalesce(item_promotion_amount(), Value(ZERO)) / F("quantity")


def returned_lines(tenant, currency, since, until):
    """Goods sold in the period and returned later (a B2B transfer has its own flow and is left out)."""
    return (
        SaleItem.objects.filter(
            sale__tenant=tenant, sale__currency=currency, sale__created_at__range=(since, until),
            sale__b2b_target_tenant__isnull=True, voided_quantity__gt=0,
        )
        .exclude(sale__status__startswith="b2b_")
        .order_by()
    )


def returned_amount():
    return F("voided_quantity") * F("total_price") / F("quantity")


def counted_expenses(tenant, currency, start, end):
    """Cash expenses on their business date, without supplier payments and staff pay
    (each counted in a column of its own)."""
    return CashExpense.objects.filter(
        tenant=tenant, currency=currency, date__range=(start, end), supplier_payment__isnull=True,
        payroll_payment__isnull=True,
    ).order_by()


def paid_salaries(tenant, currency, since, until):
    """Advances and pay given to staff in the period, by any method (a positive sum per row)."""
    from apps.payroll.models import PayrollEntry

    return PayrollEntry.objects.filter(
        tenant=tenant, currency=currency, occurred_at__range=(since, until), kind__in=PayrollEntry.PAID_KINDS,
    ).order_by()


class DailySummaryService:
    @staticmethod
    def empty_row(day: date | None) -> dict:
        return {"date": day, "receipts": 0, **{column: ZERO for column in MONEY_COLUMNS}}

    @classmethod
    def build(cls, *, tenant, start: date, end: date, currency: str = "UZS") -> dict:
        if currency not in CURRENCIES:
            raise DailySummaryError("Valyuta UZS yoki USD bo‘lishi kerak.")
        since, until = period_bounds(start, end)
        days = {}
        for offset in range((end - start).days + 1):
            day = start + timedelta(days=offset)
            days[day] = cls.empty_row(day)

        def add(day, column, value):
            if day in days and value:
                days[day][column] += value

        # Receipts and sales, by the dashboard's rule.
        receipts = counted_receipts(tenant, currency, since, until).values(day=_local_day("created_at")).annotate(count=Count("pk"))
        for row in receipts:
            add(row["day"], "receipts", row["count"])
        lines = counted_lines(tenant, currency, since, until)
        for row in lines.values(day=_local_day("sale__created_at")).annotate(
            revenue=Sum(line_sales()), profit=Sum(line_profit()), discount=Sum(line_discount()),
            promotion=Sum(line_promotion()), **paid_by_kind(line_sales()),
        ):
            add(row["day"], "sales", row["revenue"])
            add(row["day"], "gross_profit", row["profit"])
            add(row["day"], "discount", row["discount"])
            add(row["day"], "promotion", row["promotion"])
            for kind in payments.PART_KINDS:
                add(row["day"], kind, row[kind])

        # Goods sold that day and returned later.
        returned = (
            returned_lines(tenant, currency, since, until)
            .values(day=_local_day("sale__created_at"))
            .annotate(amount=Sum(returned_amount()))
        )
        for row in returned:
            add(row["day"], "returned", row["amount"])

        collected = (
            DebtPayment.objects.filter(tenant=tenant, currency=currency, is_correction=False, paid_at__range=(since, until))
            .order_by().values(day=_local_day("paid_at")).annotate(amount=Sum("amount"))
        )
        for row in collected:
            add(row["day"], "debt_collected", row["amount"])

        # Cash expenses on their business date, without supplier payments (a column of their own).
        expenses = counted_expenses(tenant, currency, start, end).values("date").annotate(amount=Sum("amount"))
        for row in expenses:
            add(row["date"], "expenses", row["amount"])

        salaries = paid_salaries(tenant, currency, since, until).values(day=_local_day("occurred_at")).annotate(
            amount=Sum("amount")
        )
        for row in salaries:
            # A payment lowers what the shop owes the person: the row is negative.
            add(row["day"], "salaries", -row["amount"])

        paid = (
            SupplierLedgerEntry.objects.filter(
                tenant=tenant, currency=currency, occurred_at__range=(since, until),
                kind__in=(SupplierLedgerEntry.KIND_PAYMENT, SupplierLedgerEntry.KIND_REFUND),
            )
            .order_by().values(day=_local_day("occurred_at")).annotate(amount=Sum("amount"))
        )
        for row in paid:
            # A payment lowers what the shop owes (a negative row); a supplier's refund raises it.
            add(row["day"], "supplier_paid", -row["amount"])

        movements = StockMovement.objects.filter(
            tenant=tenant, product_variant__product__category__currency=currency, created_at__range=(since, until),
        )
        intake = (
            movements.filter(type=StockMovement.TYPE_KIRIM).order_by()
            .values(day=_local_day("created_at"))
            .annotate(amount=Sum(F("quantity") * Coalesce("cost_price", ZERO)))
        )
        for row in intake:
            add(row["day"], "intake", row["amount"])

        # Goods that left without a sale cost what their batches cost. A batch without a cost,
        # or a movement older than batches, counts at the variant's last intake price.
        outgoing = movements.filter(type__in=tuple(OUTGOING_COLUMNS))
        from_batches = (
            BatchAllocation.objects.filter(movement__in=outgoing).order_by()
            .values("movement__type", day=_local_day("movement__created_at"))
            .annotate(amount=Sum(
                (F("quantity") - F("restored_quantity"))
                * Coalesce("batch__cost_price", "movement__product_variant__stock__last_cost_price", ZERO)
            ))
        )
        for row in from_batches:
            add(row["day"], OUTGOING_COLUMNS[row["movement__type"]], row["amount"])
        without_batches = (
            outgoing.filter(batch_allocations__isnull=True).order_by()
            .values("type", day=_local_day("created_at"))
            .annotate(amount=Sum(F("quantity") * Coalesce("product_variant__stock__last_cost_price", ZERO)))
        )
        for row in without_batches:
            add(row["day"], OUTGOING_COLUMNS[row["type"]], row["amount"])

        totals = cls.empty_row(None)
        del totals["date"]
        for row in days.values():
            for key in MONEY_COLUMNS:
                row[key] = row[key].quantize(CENT)
            row["net_profit"] = row["gross_profit"] - row["expenses"] - row["salaries"] - row["write_offs"]
            totals["receipts"] += row["receipts"]
            for key in MONEY_COLUMNS:
                totals[key] += row[key]
        return {"currency": currency, "date_from": start, "date_to": end, "days": list(days.values()), "totals": totals}


def excel_rows(report):
    """One Excel row per day, cells in LABELS order (the totals go on the summary sheet)."""
    keys = list(LABELS)
    for row in report["days"]:
        yield [row[key] for key in keys]
