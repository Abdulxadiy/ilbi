"""Period report (the owner's monthly report, 2026-12-06): one period, one currency, seen from
several sides: the overview, every day, every product, category, seller and expense.

It counts with the day-by-day report's rules (``daily_summary_service``): sales follow the
dashboard (a returned line stops counting on the day it was sold), so the totals of every
breakdown here equal that report's totals for the same days. Breakdowns are summed by the
database in groups, so the rows read grow with the products and sellers, not with the sales.
"""

from calendar import monthrange
from decimal import Decimal

from django.db.models import Count, F, Sum

from apps.accounts.models import User
from apps.accounts.services.deputy_service import acting_name
from apps.analytics.services.daily_summary_service import (
    CENT,
    ZERO,
    DailySummaryService,
    counted_expenses,
    counted_lines,
    counted_receipts,
    line_cost,
    line_discount,
    line_profit,
    line_promotion,
    line_sales,
    paid_by_kind,
    period_bounds,
    returned_amount,
    returned_lines,
)
from apps.analytics.services.daily_summary_service import (
    NOTES as DAILY_NOTES,
)
from apps.sales import payments as paid
from apps.sales.models import Sale

MONTHS = (
    "Yanvar", "Fevral", "Mart", "Aprel", "May", "Iyun",
    "Iyul", "Avgust", "Sentabr", "Oktabr", "Noyabr", "Dekabr",
)
TOP_ON_SCREEN = 20
TOP_IN_OVERVIEW = 10
# "mixed" never appears as a payment of its own here: a receipt counts under each part
# it was paid with, bonus points (F-10) included.
PAYMENT_LABELS = {**dict(Sale.PAYMENT_CHOICES), paid.BONUS: paid.LABELS[paid.BONUS]}
NOTES = [
    *DAILY_NOTES,
    ("O‘rtacha chek", "Savdo ÷ cheklar soni."),
    ("Marja", "Yalpi foyda ÷ Savdo."),
    ("Savdodagi ulushi", "Qatordagi savdo ÷ davrdagi jami savdo."),
    ("Tovarlar", "Davrda sotilib, qaytarilmay qolgan miqdor va summa. Tannarx — sotilgan tovarning sotuv paytidagi tannarxi."),
    ("Sotuvchilar", "Chekni urgan xodim bo‘yicha. Qaytarildi — shu xodim sotgan, keyin qaytarilgan tovarlar."),
    ("Xarajatlar", "Kassa chiqimlari turi bo‘yicha, ta’minotchiga to‘lovlarsiz."),
]


def is_whole_month(start, end):
    return start.day == 1 and start.year == end.year and start.month == end.month and (
        end.day == monthrange(end.year, end.month)[1]
    )


def report_title(start, end):
    if is_whole_month(start, end):
        return f"Oylik hisobot: {MONTHS[start.month - 1]} {start.year}"
    return "Davr hisoboti"


def report_file_name(start, end, currency):
    if is_whole_month(start, end):
        return f"ilbi-oylik-hisobot-{start:%Y-%m}-{currency}.xlsx"
    return f"ilbi-davr-hisoboti-{start.isoformat()}-{end.isoformat()}-{currency}.xlsx"


def _money(value):
    return (value or ZERO).quantize(CENT)


def _share(part, whole):
    """A fraction of the whole (Excel shows it as a percent); None when there is no whole."""
    if not whole:
        return None
    return (Decimal(part) / Decimal(whole)).quantize(Decimal("0.0001"))


def _person(user):
    return (user.get_full_name() or user.username).strip() if user else "Noma’lum"


class PeriodReportService:
    @classmethod
    def build(cls, *, tenant, start, end, currency="UZS"):
        daily = DailySummaryService.build(tenant=tenant, start=start, end=end, currency=currency)
        totals = daily["totals"]
        since, until = period_bounds(start, end)
        lines = counted_lines(tenant, currency, since, until)
        sales_total = totals["sales"]

        def money_row(row, *keys):
            for key in keys:
                row[key] = _money(row[key])
            return row

        products = [
            money_row(row, "sales", "discount", "promotion", "cost", "profit")
            for row in lines.values(
                "product_variant_id",
                product=F("product_variant__product__name"),
                variant=F("product_variant__name"),
                sku=F("product_variant__sku"),
                unit=F("product_variant__unit"),
                category=F("product_variant__product__category__name"),
            )
            # Not "quantity": an annotation of that name would hide the line's own quantity.
            .annotate(
                sold=Sum("active_quantity"), sales=Sum(line_sales()), discount=Sum(line_discount()),
                promotion=Sum(line_promotion()), cost=Sum(line_cost()), profit=Sum(line_profit()),
            )
            .order_by("-sales", "product", "variant", "product_variant_id")
        ]
        for row in products:
            row["quantity"] = row.pop("sold")
            row["margin"] = _share(row["profit"], row["sales"])
            row["share"] = _share(row["sales"], sales_total)

        categories = [
            money_row(row, "sales", "discount", "promotion", "cost", "profit")
            for row in lines.values(
                category_id=F("product_variant__product__category_id"),
                name=F("product_variant__product__category__name"),
            )
            .annotate(
                products=Count("product_variant_id", distinct=True), sales=Sum(line_sales()),
                discount=Sum(line_discount()), promotion=Sum(line_promotion()), cost=Sum(line_cost()),
                profit=Sum(line_profit()),
            )
            .order_by("-sales", "name")
        ]
        for row in categories:
            row["margin"] = _share(row["profit"], row["sales"])
            row["share"] = _share(row["sales"], sales_total)

        sellers = {}

        def seller(user_id):
            return sellers.setdefault(user_id, {
                "user_id": user_id, "name": "", "receipts": 0, "sales": ZERO, "cash": ZERO, "card": ZERO,
                "debt": ZERO, "bonus": ZERO, "discount": ZERO, "promotion": ZERO, "returned": ZERO,
                "profit": ZERO,
            })

        for row in lines.values("sale__sold_by_id").annotate(
            sales=Sum(line_sales()), discount=Sum(line_discount()), promotion=Sum(line_promotion()),
            profit=Sum(line_profit()), **paid_by_kind(line_sales()),
        ):
            entry = seller(row["sale__sold_by_id"])
            entry["sales"] += row["sales"] or ZERO
            entry["discount"] += row["discount"] or ZERO
            entry["promotion"] += row["promotion"] or ZERO
            entry["profit"] += row["profit"] or ZERO
            for kind in paid.PART_KINDS:
                entry[kind] += row[kind] or ZERO
        for row in counted_receipts(tenant, currency, since, until).values("sold_by_id").annotate(count=Count("pk")):
            seller(row["sold_by_id"])["receipts"] += row["count"]
        for row in returned_lines(tenant, currency, since, until).values("sale__sold_by_id").annotate(
            amount=Sum(returned_amount())
        ):
            seller(row["sale__sold_by_id"])["returned"] += row["amount"] or ZERO
        people = User.objects.in_bulk([key for key in sellers if key is not None])
        for entry in sellers.values():
            person = people.get(entry["user_id"])
            entry["name"] = acting_name(person, tenant.pk, fallback="Noma’lum") if person else _person(None)
            money_row(
                entry, "sales", "cash", "card", "debt", "bonus", "discount", "promotion", "returned", "profit",
            )
            entry["average"] = _money(entry["sales"] / entry["receipts"]) if entry["receipts"] else ZERO
            entry["share"] = _share(entry["sales"], sales_total)
        seller_rows = sorted(sellers.values(), key=lambda row: (-row["sales"], row["name"]))

        # A mixed receipt (F-04) counts under each kind it took money in.
        receipts_by_payment = counted_receipts(tenant, currency, since, until).aggregate(
            **{kind: Count("pk", filter=paid.has_part(kind)) for kind in paid.PART_KINDS}
        )
        payments = [
            {
                "key": key, "label": PAYMENT_LABELS[key], "receipts": receipts_by_payment.get(key, 0),
                "amount": totals[key], "share": _share(totals[key], sales_total),
            }
            for key in paid.PART_KINDS
            # Bonus shows up only where a receipt was paid with points.
            if key != paid.BONUS or receipts_by_payment.get(key, 0) or totals[key]
        ]

        expenses = counted_expenses(tenant, currency, start, end)
        expense_kinds = [
            {"category": row["category"], "count": row["count"], "amount": _money(row["amount"]),
             "share": _share(row["amount"], totals["expenses"])}
            for row in expenses.values("category").annotate(count=Count("pk"), amount=Sum("amount")).order_by("-amount", "category")
        ]

        return {
            "currency": currency,
            "date_from": start,
            "date_to": end,
            "title": report_title(start, end),
            "daily": daily,
            "totals": totals,
            "overview": cls.overview(totals, payments, products, expense_kinds, currency),
            "products": products,
            "categories": categories,
            "sellers": seller_rows,
            "payments": payments,
            "expense_kinds": expense_kinds,
            # The expense list is read only for the Excel file, row by row.
            "expenses": expenses.select_related("recorded_by").order_by("date", "created_at", "pk"),
        }

    @staticmethod
    def overview(totals, payments, products, expense_kinds, currency):
        """The first page: sections of label, value and a short explanation."""
        sales, receipts = totals["sales"], totals["receipts"]
        average = _money(sales / receipts) if receipts else ZERO

        def row(key, label, value, note="", kind="money"):
            return {"key": key, "label": label, "value": value, "kind": kind, "note": note}

        sections = [
            {"key": "sales", "title": "Savdo va cheklar", "rows": [
                row("sales", "Savdo", sales, "Qaytarilgan tovarlarsiz, chegirmadan keyin."),
                row("receipts", "Cheklar soni", receipts, kind="count"),
                row("average", "O‘rtacha chek", average, "Savdo ÷ cheklar soni."),
                row("returned", "Qaytarildi", totals["returned"], "Davrda sotilib, keyin qaytarilgan tovarlar."),
                row("discount", "Chegirma", totals["discount"], "Kassada berilgan chegirma (savdo allaqachon undan keyin)."),
                *([row("promotion", "Aksiyalar", totals["promotion"], "Aksiyalar tushirgan summa (savdo allaqachon undan keyin).")]
                  if totals["promotion"] else []),
                *([row("bonus", "Bonus bilan to‘landi", totals["bonus"],
                       "Cheklarning mijoz ballari bilan to‘langan qismi: tovar sotilgan, pul kassaga tushmagan.")]
                  if totals["bonus"] else []),
                row("debt_collected", "Qaytgan qarz", totals["debt_collected"], "Mijozlar davrda to‘lagan nasiya."),
            ]},
            {"key": "profit", "title": "Foyda", "rows": [
                row("gross_profit", "Yalpi foyda", totals["gross_profit"], "Savdo (QQSsiz) − sotilgan tovar tannarxi."),
                row("margin", "Marja", _share(totals["gross_profit"], sales), "Yalpi foyda ÷ Savdo.", kind="percent"),
                row("expenses", "Xarajat", totals["expenses"], "Kassa chiqimlari, ta’minotchiga to‘lov va ish haqisiz."),
                *([row("salaries", "Ish haqi to‘landi", totals["salaries"],
                       "Xodimlarga berilgan avans va oylik: kassadan, karta yoki bank orqali.")]
                  if totals["salaries"] else []),
                row("write_offs", "Hisobdan chiqarildi", totals["write_offs"], "Buzilgan, muddati o‘tgan tovarlar tannarxi."),
                row("net_profit", "Sof foyda", totals["net_profit"],
                    "Yalpi foyda − Xarajat − Ish haqi − Hisobdan chiqarildi." if totals["salaries"]
                    else "Yalpi foyda − Xarajat − Hisobdan chiqarildi."),
            ]},
            {"key": "payments", "title": "To‘lov turlari", "rows": [
                row(payment["key"], payment["label"], payment["amount"],
                    " · ".join(part for part in (f"{payment['receipts']} ta chek", percent_text(payment["share"])) if part))
                for payment in payments
            ]},
            {"key": "stock", "title": "Ombor va ta’minotchilar", "rows": [
                row("intake", "Kirim (tannarx)", totals["intake"], "Omborga kelgan tovarlar tannarxi."),
                row("supplier_returns", "Ta’minotchiga qaytarildi", totals["supplier_returns"], "Tannarx bo‘yicha."),
                row("supplier_paid", "Ta’minotchiga to‘landi", totals["supplier_paid"], "Ular qaytargan pul ayirilgan."),
            ]},
        ]
        if products:
            sections.append({"key": "top_products", "title": f"Eng ko‘p savdo bo‘lgan {min(len(products), TOP_IN_OVERVIEW)} tovar", "rows": [
                row(
                    f"product-{item['product_variant_id']}",
                    product_label(item),
                    item["sales"],
                    f"Sotildi: {quantity_text(item['quantity'])} {item['unit']} · foyda {money_text(item['profit'])} {currency}",
                )
                for item in products[:TOP_IN_OVERVIEW]
            ]})
        if expense_kinds:
            sections.append({"key": "expense_kinds", "title": "Xarajatlar turlari bo‘yicha", "rows": [
                row(f"expense-{index}", kind["category"], kind["amount"], f"{kind['count']} ta yozuv")
                for index, kind in enumerate(expense_kinds)
            ]})
        return sections


def product_label(row):
    variant = (row.get("variant") or "").strip()
    return f"{row['product']} ({variant})" if variant else row["product"]


def quantity_text(value):
    text = format((value or ZERO).normalize(), "f")
    return text if "." not in text else text.rstrip("0").rstrip(".")


def money_text(value):
    return format(_money(value), ",.2f").replace(",", " ")


def percent_text(share):
    return "" if share is None else f"savdoning {format(share * 100, '.1f')}%"
