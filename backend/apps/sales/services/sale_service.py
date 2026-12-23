import hashlib
import json
import logging
from collections import defaultdict
from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.conf import settings
from django.db import transaction

from apps.accounts.services import deputy_service
from apps.catalog.models import ProductVariant
from apps.core import event_clock as timezone
from apps.core.formatting import format_money
from apps.inventory.services import StockService, StockServiceError, whole_pieces_error
from apps.inventory.services.stock_service import quantity_text
from apps.inventory.services.batch_service import BatchService
from apps.sales import bonus, discounts, payments, promotions as promos
from apps.sales.document_identity import document_snapshot
from apps.sales.models import Counterparty, Notification, Sale, SaleItem
from apps.sales.receipt_items import product_snapshot
from apps.sales.taxes import money
from apps.desktop_sync.protocol import replaying
from apps.sales.services.debt_limit_service import DebtLimitService
from apps.sales.services.debt_reminder_service import UNSET, set_debt_due_date
from apps.sales.services.debt_service import DebtService
from apps.tenants.seller_profile_service import sales_block_reason
from apps.tenants.receipt_settings import receipt_settings

logger = logging.getLogger(__name__)
# The till's USD sale (see SaleService.create_sale).
USD_SALE_PERMISSION = "sales.sell_in_usd"


class SaleServiceError(Exception):
    pass


def variant_label(variant):
    label = variant.product.name
    if variant.name and variant.name.lower() != 'standart' and variant.name != variant.product.name:
        label = f"{variant.product.name} ({variant.name})"
    return label


class InsufficientStockError(SaleServiceError, StockServiceError):
    pass


class SaleService:
    @staticmethod
    def _assert_seller_ready(tenant, *, buyer=False):
        reason = sales_block_reason(tenant)
        if reason:
            raise SaleServiceError(f"Qabul qiluvchi do‘kon: {reason}" if buyer else reason)

    @staticmethod
    def _next_receipt_number(tenant, currency) -> str:
        from apps.desktop_sync.protocol import hinted_receipt
        if hint := hinted_receipt(currency=currency):
            return hint["receipt_number"]
        from apps.tenants.models import Tenant
        # Row-level lock on tenant serializes receipt number generation per tenant
        tenant = Tenant.objects.select_for_update(of=("self",)).select_related("seller_profile").get(pk=tenant.pk)

        today_str = timezone.localtime().strftime('%Y%m%d')
        prefix = f"POS-{today_str}-"
        if getattr(settings, "DESKTOP_MODE", False):
            from apps.desktop_sync.local import get_state
            device = get_state("device")
            prefix = f"O{device['device_id'].replace('-', '')[:6]}-{today_str}-"
        
        last_sale = (
            Sale.objects.filter(tenant=tenant, receipt_number__startswith=prefix)
            .order_by('-id')
            .first()
        )
        if last_sale and last_sale.receipt_number.startswith(prefix):
            try:
                last_seq = int(last_sale.receipt_number.split('-')[-1])
                next_seq = last_seq + 1
            except (ValueError, IndexError):
                next_seq = Sale.objects.filter(tenant=tenant, receipt_number__startswith=prefix).count() + 1
        else:
            next_seq = 1
        return f"{prefix}{next_seq:04d}"

    @staticmethod
    def _plan_discounts(tenant, user, items_by_currency, receipt):
        """Each currency group's discounts, after the giver's permission and limit (F-03).

        A queued desktop sale already happened at the till, which checked both with its
        replica's permissions and the limit the cloud last sent it; the cloud records it
        as it was."""
        from apps.accounts.services.permission_service import PermissionService

        checked = not replaying.get()
        if checked and not PermissionService.has_permission(user, discounts.PERMISSION, tenant=tenant):
            raise SaleServiceError("Chegirma berishga ruxsatingiz yo‘q. Do‘kon egasidan “Chegirma berish” ruxsatini so‘rang.")
        limit = None if not checked or deputy_service.acts_as_owner(user, tenant) else discounts.max_discount_percent(tenant)
        plans = {}
        try:
            for currency, items in items_by_currency.items():
                plans[currency] = discounts.plan_discounts(
                    [(item['variant'].id, variant_label(item['variant']), item['base'], item['discount'])
                     for item in items],
                    receipt, currency,
                )
                if limit is not None:
                    discounts.check_limit(plans[currency], limit)
        except discounts.DiscountError as exc:
            raise SaleServiceError(str(exc)) from exc
        return plans

    @staticmethod
    def _plan_promotions(tenant, items_by_currency, claim, *, excluded):
        """Each currency group's promotions (F-11, see apps.sales.promotions).

        The till sends what it showed; the server works it out again and refuses a sale
        whose promotions changed meanwhile. A replayed desktop sale already happened at the
        till, so the cloud records its claim as it was."""
        if excluded:
            if claim:
                raise SaleServiceError("Ulgurji va B2B savdoda aksiya qo‘llanmaydi: savatni yangilang.")
            return {}
        lines_by_currency = {
            currency: [
                promos.Line(
                    item['variant'].id, variant_label(item['variant']), item['quantity'], item['unit_price'],
                    item['variant'].product.category_id,
                )
                for item in items
            ]
            for currency, items in items_by_currency.items()
            # Promotions are in so'm: a dollar receipt gets none.
            if currency == Sale.CURRENCY_UZS
        }
        plans = {}
        try:
            if replaying.get():
                used = 0
                for currency, lines in lines_by_currency.items():
                    keys = {line.key for line in lines}
                    rows = [row for row in claim if isinstance(row, dict) and str(row.get("variant")) in {str(key) for key in keys}]
                    used += len(rows)
                    plans[currency] = promos.from_claim(rows, lines)
                if used != len(claim):
                    raise promos.PromotionError("Chekdagi aksiyalar savatga mos kelmadi.")
                return plans
            rules = promos.running_rules(tenant)
            for currency, lines in lines_by_currency.items():
                plans[currency] = promos.plan(rules, lines)
            computed = [row for plan in plans.values() for row in promos.claim_rows(plan)]
            if promos.canonical(computed) != promos.canonical(claim):
                raise promos.PromotionsChanged(
                    "Aksiyalar o‘zgardi: savat yangi aksiyalar bilan qayta hisoblandi. Summani tekshirib, qayta yuboring.",
                    quote=promos.quote_payload(plans, lines_by_currency, tenant),
                )
        except promos.PromotionsChanged:
            raise
        except promos.PromotionError as exc:
            raise SaleServiceError(str(exc)) from exc
        return plans

    @staticmethod
    def _to_usd(value, rate):
        if value is None:
            return None
        return (Decimal(str(value)) / rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    @staticmethod
    def _usd_sale_rate(tenant, user, usd_rate) -> Decimal:
        """The rate of a USD sale: the one the till showed, if it is still the shop's rate.

        A queued desktop sale keeps the rate it was rung up at, and the offline app trusts
        the rate its till read; both were checked where the sale was made."""
        from apps.accounts.services.permission_service import PermissionService

        try:
            rate = Decimal(str(usd_rate)).quantize(Decimal("0.01"))
        except (ArithmeticError, TypeError, ValueError):
            rate = None
        if rate is None or not rate.is_finite() or rate <= 0:
            raise SaleServiceError("USD savdo uchun kurs (1 USD = ? UZS) kerak.")
        if replaying.get():
            return rate
        if not PermissionService.has_permission(user, USD_SALE_PERMISSION, tenant=tenant):
            raise SaleServiceError("USD savdo qilishga ruxsatingiz yo‘q. Do‘kon egasidan «USD’da sotish» ruxsatini so‘rang.")
        if not getattr(settings, "DESKTOP_MODE", False):
            current = tenant.effective_usd_rate
            if current is None or Decimal(current).quantize(Decimal("0.01")) != rate:
                shown = format_money(current, "UZS") if current is not None else "olinmagan"
                raise SaleServiceError(f"Do‘kon kursi o‘zgardi (hozir 1 USD = {shown}). Kassani yangilab, qayta urinib ko‘ring.")
        return rate

    @classmethod
    @transaction.atomic
    def create_sale(
        cls,
        *,
        tenant,
        user,
        items_data: list,
        payment_type: str = 'cash',
        counterparty: Counterparty = None,
        is_partner_sale: bool = False,
        idempotency_key: str = None,
        expected_tax_settings: dict = None,
        debt_due_date=UNSET,
        allow_over_limit: bool = False,
        discount: dict = None,
        payment_parts: dict = None,
        promotions: list = None,
        sale_currency: str = Sale.CURRENCY_UZS,
        usd_rate=None,
        wholesale2: bool = False,
        new_customer: dict = None,
    ) -> list[Sale]:
        """
        Creates a POS sale. Goods of a dollar category are always sold in dollars: a cart
        with so'm and dollar goods makes a so'm receipt and a dollar receipt.

        A credit sale past the customer's debt limit is refused unless ``allow_over_limit``
        comes from a user who may confirm it. The flag is a confirmation, not part of the
        cart, so it stays out of the idempotency fingerprint.

        Each item may carry its own ``discount`` and ``discount`` is the receipt's, each
        ``{"kind": "percent"|"amount", "value": ...}`` (F-03, see apps.sales.discounts).
        They are part of the cart, so they enter the fingerprint, but only when given:
        a sale without a discount hashes as it always did.

        ``payment_type="mixed"`` splits the receipt between cash, card and debt by
        ``payment_parts`` (F-04, see apps.sales.payments); the parts must add up to the
        receipt's total, and they enter the fingerprint too.

        ``promotions`` is what the till's quote said the cart gets (F-11, see
        apps.sales.promotions): the server checks it and refuses a sale whose promotions
        changed. Left out (an older app), the sale gets no promotions.

        A ``bonus`` part among ``payment_parts`` pays with the customer's points (F-10, see
        apps.sales.bonus); a receipt with one stays "mixed" even when bonus covers all of
        it. What the receipt earns is worked out from the shop's tiers once its total is
        known, and both are kept in ``receipt_snapshot["bonus"]``.

        ``sale_currency="USD"`` is the till's USD sale: one receipt in dollars, whatever the
        goods' own currency. So'm prices are divided by ``usd_rate`` (the shop's rate the till
        showed, which must still be the shop's rate), and the receipt, its payments, the
        customer's debt and the cash drawer count dollars. The rate is kept in
        ``receipt_snapshot["usd_sale"]``. It needs ``sales.sell_in_usd``; bonus points,
        promotions and sales to another shop stay in so'm.

        ``is_partner_sale`` is the till's wholesale box: lines default to Ulgurji 1
        (``price_partner``). ``wholesale2`` is the second, hidden box: a wholesale sale whose
        lines default to Ulgurji 2 (``price_min``), or to Ulgurji 1 where Ulgurji 2 is not set.
        It needs ``catalog.view_wholesale2`` and enters the fingerprint only when set.

        ``new_customer`` is the customer the cashier saves with this sale, any kind of payment:
        ``{"name", "phone_number", "phone_number_2"}``, the numbers optional. They are saved
        together with the receipt or not at all (see CounterpartyService.save_at_sale), so a
        repeated request never saves them twice. Whoever may sell may save one.
        """
        from apps.tenants.models import Tenant
        # A stable row exists even on a shop's first sale. Acquire it BEFORE the
        # replay lookup so simultaneous requests cannot both miss the same key.
        tenant = Tenant.objects.select_for_update(of=("self",)).select_related("seller_profile").get(pk=tenant.pk)
        if wholesale2:
            from apps.catalog import wholesale as wholesale_prices

            if not wholesale_prices.user_may(user, tenant):
                raise SaleServiceError("Bu narxlar bilan sotish uchun ruxsatingiz yo‘q.")
            is_partner_sale = True
        canonical = {
            "payment_type": payment_type, "counterparty": getattr(counterparty, "pk", None),
            "partner": is_partner_sale,
            **({"wholesale2": True} if wholesale2 else {}),
            "items": sorted([
                {"variant": int(item['product_variant_id']),
                 "quantity": str(Decimal(str(item['quantity'])).normalize()),
                 "price": str(Decimal(str(item['unit_price'])).normalize()) if item.get('unit_price') is not None else None,
                 **({"discount": discounts.canonical(item["discount"])} if item.get("discount") else {})}
                for item in items_data
            ], key=lambda item: (item['variant'], item['quantity'], str(item['price']))),
        }
        if new_customer and counterparty:
            raise SaleServiceError("Mijozni ro‘yxatdan tanlang yoki yangisini kiriting: ikkalasi birga bo‘lmaydi.")
        if new_customer:
            canonical["new_customer"] = {key: str(value) for key, value in new_customer.items() if value}
        if discount:
            canonical["discount"] = discounts.canonical(discount)
        if sale_currency not in (Sale.CURRENCY_UZS, Sale.CURRENCY_USD):
            raise SaleServiceError("Savdo valyutasi UZS yoki USD bo‘lishi kerak.")
        usd_sale = sale_currency == Sale.CURRENCY_USD
        if usd_sale:
            # Only a USD sale adds to the fingerprint: a so'm sale hashes as it always did.
            canonical["sale_currency"] = Sale.CURRENCY_USD
            canonical["usd_rate"] = str(Decimal(str(usd_rate or 0)).normalize())
        if promotions is not None:
            try:
                canonical["promotions"] = promos.canonical(promotions)
            except promos.PromotionError as exc:
                raise SaleServiceError(str(exc)) from exc
        parts = None
        if payment_type == Sale.PAYMENT_MIXED:
            try:
                parts = payments.parse_parts(payment_parts)
            except payments.PaymentError as exc:
                raise SaleServiceError(str(exc)) from exc
            canonical["payments"] = payments.canonical(parts)
        elif payment_parts:
            raise SaleServiceError("To‘lov qismlari faqat aralash to‘lovda yuboriladi.")
        elif payment_type not in payments.KINDS:
            raise SaleServiceError("To‘lov turi naqd, karta, nasiya yoki aralash bo‘lishi kerak.")
        # A mix that leaves one kind is saved as that kind. Bonus is not one of
        # Sale.payment_type's values, so a receipt paid with points alone stays "mixed".
        if parts is not None and len(parts) == 1 and next(iter(parts)) in payments.KINDS:
            payment_type = next(iter(parts))
            parts = None
        bonus_part = parts.get(payments.BONUS, Decimal("0.00")) if parts is not None else Decimal("0.00")
        debt_part = payment_type == Sale.PAYMENT_DEBT or bool(parts and payments.DEBT in parts)
        if debt_due_date is not UNSET:
            if not debt_part:
                raise SaleServiceError('Qaytarish sanasi faqat nasiya savdosida belgilanadi.')
            canonical['debt_due_date'] = debt_due_date.isoformat() if debt_due_date else None
        fingerprint = hashlib.sha256(json.dumps(canonical, sort_keys=True).encode()).hexdigest()
        idempotency_key = (idempotency_key or "").strip() or None
        if idempotency_key:
            existing_sales = list(
                Sale.objects.filter(tenant=tenant, idempotency_key=idempotency_key).order_by('pk')
            )
            if existing_sales:
                if any(sale.request_fingerprint != fingerprint for sale in existing_sales):
                    raise SaleServiceError("Idempotency kaliti boshqa savat uchun ishlatilgan.")
                return existing_sales

        if expected_tax_settings is not None:
            current = receipt_settings(tenant)
            if not isinstance(expected_tax_settings, dict) or any(
                expected_tax_settings.get(field) != current[field]
                for field in ("is_vat_payer", "vat_rate", "price_includes_vat")
            ):
                raise SaleServiceError("Soliq sozlamalari o‘zgardi. To‘lov oynasini qayta oching.")

        if not items_data:
            raise SaleServiceError("Savatda kamida bitta tovar bo'lishi shart.")

        cls._assert_seller_ready(tenant)

        if new_customer:
            from apps.sales.services.counterparty_service import CounterpartyService, CounterpartyServiceError
            try:
                counterparty = CounterpartyService.save_at_sale(
                    tenant=tenant, actor=user, on_credit=debt_part, **new_customer,
                )
            except CounterpartyServiceError as exc:
                raise SaleServiceError(str(exc)) from exc

        is_b2b_sale = bool(counterparty and counterparty.target_tenant)
        if is_b2b_sale:
            target_tenant = counterparty.target_tenant
            cls._assert_seller_ready(target_tenant, buyer=True)
            if tenant.seller_profile_id == target_tenant.seller_profile_id:
                raise SaleServiceError("Bir xil sotuvchi profilidagi do‘konlar ichki transferdan foydalanadi, B2B savdodan emas.")

        if len(items_data) > 100:
            raise SaleServiceError("Bitta chekda ko'pi bilan 100 ta tovar bo'lishi mumkin.")
        has_discount = bool(discount) or any(item.get("discount") for item in items_data)
        if has_discount and is_b2b_sale:
            raise SaleServiceError("B2B savdoda chegirma berilmaydi: narxni do‘konlar o‘zaro kelishadi.")
        if parts is not None and is_b2b_sale:
            raise SaleServiceError("B2B savdo bitta to‘lov turida rasmiylashtiriladi.")
        if bonus_part and is_partner_sale:
            raise SaleServiceError("Ulgurji savdoda bonus ball ishlatilmaydi: u chakana mijozlar uchun.")
        if bonus_part and not counterparty:
            raise SaleServiceError("Bonus bilan to‘lash uchun mijozni tanlang: ballar mijoz kartasida turadi.")
        rate = cls._usd_sale_rate(tenant, user, usd_rate) if usd_sale else None
        if usd_sale and is_b2b_sale:
            raise SaleServiceError("Boshqa do‘konga (B2B) savdo USD rejimida qilinmaydi.")
        if usd_sale and bonus_part:
            raise SaleServiceError("USD savdoda bonus ball bilan to‘lanmaydi: ballar so‘mda.")
        if usd_sale and promotions:
            raise SaleServiceError("USD savdoda aksiyalar qo‘llanmaydi. Aksiyani so‘mdagi savdoda bering.")
        if len({item["product_variant_id"] for item in items_data}) != len(items_data):
            raise SaleServiceError("Bir variant savatda takrorlanmasligi kerak; miqdorlarini birlashtiring.")

        if debt_part and not counterparty:
            raise SaleServiceError("Qarz (nasiya) savdosi uchun kontragent tanlanishi shart.")
        if counterparty:
            if counterparty.tenant_id != tenant.id or not counterparty.is_active:
                raise SaleServiceError("Kontragent faol va shu do‘konga tegishli bo‘lishi kerak.")
            counterparty = Counterparty.objects.select_for_update().get(pk=counterparty.pk)
            if not counterparty.is_active:
                raise SaleServiceError("Kontragent arxivlangan.")
        from apps.cashbox.services.cashbox_service import CashboxService, CashboxServiceError
        try:
            shift = CashboxService.lock_open_shift(tenant)
        except CashboxServiceError as exc:
            raise SaleServiceError(str(exc)) from exc

        # Load all variants
        variant_ids = [item['product_variant_id'] for item in items_data]
        variants_by_id = {
            v.id: v for v in ProductVariant.objects.select_related('product__category').filter(
                id__in=variant_ids, tenant=tenant, is_active=True
            )
        }

        if len(variants_by_id) != len(set(variant_ids)):
            raise SaleServiceError("Ayrim tovarlar topilmadi yoki nofaol holatda.")

        # Retain the grouping boundary for future provider-specific sale types;
        # the current retail POS gate accepts UZS only.
        items_by_currency = defaultdict(list)
        for item in sorted(items_data, key=lambda entry: entry['product_variant_id']):
            variant = variants_by_id[item['product_variant_id']]
            qty = Decimal(str(item['quantity']))
            if qty <= 0:
                raise SaleServiceError(f"{variant_label(variant)} uchun miqdor 0 dan katta bo'lishi shart.")
            if message := whole_pieces_error(variant, qty):
                raise SaleServiceError(message)
            # A so'm-priced line of a USD sale: its catalog prices and cost in dollars.
            converts = usd_sale and variant.currency == Sale.CURRENCY_UZS

            def priced(value, converts=converts):
                return cls._to_usd(value, rate) if converts else value

            # One stock and one catalog price per variant per tenant.
            from apps.inventory.models import Stock
            stock_rec = Stock.objects.select_for_update().filter(tenant=tenant, product_variant=variant).first()

            if is_partner_sale:
                # Ulgurji 2 where the hidden box is on and the goods have one, else Ulgurji 1.
                effective_partner = priced(
                    variant.price_min if wholesale2 and variant.price_min > 0 else variant.price_partner
                )
                if effective_partner is None or effective_partner <= 0:
                    raise SaleServiceError(
                        f"{variant_label(variant)} uchun ulgurji narx belgilanmagan. To'ldirish majburiy."
                    )
                unit_price = Decimal(str(item.get('unit_price', effective_partner)))
            else:
                effective_rec = priced(variant.price_recommended)
                unit_price = Decimal(str(item.get('unit_price', effective_rec)))

            if unit_price <= 0:
                raise SaleServiceError(f"{variant_label(variant)} narxi 0 dan katta bo'lishi shart.")

            items_by_currency[Sale.CURRENCY_USD if usd_sale else variant.currency].append({
                'variant': variant,
                'converts': converts,
                'quantity': qty,
                'unit_price': unit_price,
                'stock_rec': stock_rec,
                'discount': item.get('discount'),
                # quantity × price; promotions below take their part off it before any discount.
                'base': money(qty * unit_price),
            })

        if parts is not None and len(items_by_currency) > 1:
            raise SaleServiceError("Aralash to‘lov bitta valyutadagi chek uchun.")
        if bonus_part and set(items_by_currency) != {Sale.CURRENCY_UZS}:
            raise SaleServiceError("Bonus ball faqat so‘mdagi chekni to‘laydi: ballar so‘mda.")
        if discount and len(items_by_currency) > 1:
            raise SaleServiceError(
                "Chek chegirmasi bitta valyutadagi chek uchun: dollar va so‘mdagi tovarlar alohida chek bo‘ladi."
            )
        promotion_plans = (
            cls._plan_promotions(tenant, items_by_currency, promotions, excluded=is_partner_sale or is_b2b_sale)
            if promotions is not None else {}
        )
        for currency, items in items_by_currency.items():
            offs = promotion_plans[currency].off_by_line() if currency in promotion_plans else {}
            for item in items:
                item['promotion_off'] = offs.get(item['variant'].id, Decimal('0.00'))
                item['full_base'] = item['base']
                item['base'] = item['base'] - item['promotion_off']
        plans = cls._plan_discounts(tenant, user, items_by_currency, discount) if has_discount else {}
        tax = {
            "is_vat_payer": tenant.is_vat_payer, "vat_rate": tenant.vat_rate,
            "price_includes_vat": tenant.price_includes_vat,
        }

        created_sales = []

        # Sort each currency's items by variant id to prevent deadlocks,
        # and the so'm receipt always first, so the till and the cloud make them in one order.
        for currency in (Sale.CURRENCY_UZS, Sale.CURRENCY_USD):
            currency_items = items_by_currency.get(currency)
            if not currency_items:
                continue
            sorted_items = sorted(currency_items, key=lambda x: x['variant'].id)
            receipt_number = cls._next_receipt_number(tenant, currency)

            is_b2b = bool(counterparty and counterparty.target_tenant)
            status = Sale.STATUS_B2B_PENDING if is_b2b else Sale.STATUS_COMPLETED
            b2b_expires_at = timezone.now() + timedelta(days=7) if is_b2b else None

            # Each line's money after any discount, worked out before anything is written.
            plan = plans.get(currency) or discounts.plan_discounts(
                [(item['variant'].id, variant_label(item['variant']), item['base'], None)
                 for item in sorted_items]
            )
            lines = plan.by_key()
            priced = {item['variant'].id: discounts.line_money(lines[item['variant'].id], tax) for item in sorted_items}
            promotion_plan = promotion_plans.get(currency) or promos.PromotionPlan()
            promotion_effects = promotion_plan.by_line()
            promotion_saved = {
                item['variant'].id: promos.saved_amount(item['full_base'], item['promotion_off'], tax)
                for item in sorted_items
            }
            snapshot = document_snapshot(tenant, user, counterparty)
            if promotion_plan.effects:
                snapshot["promotion"] = promos.receipt_snapshot(promotion_plan, list(promotion_saved.values()))
            if plan.any:
                snapshot["discount"] = discounts.receipt_snapshot(
                    plan, [saved for _, saved in priced.values()],
                    total_before=sum((saved["amount"] + amounts[2] for amounts, saved in priced.values()), Decimal("0.00")),
                )
            if parts is not None:
                snapshot["payment"] = payments.snapshot(parts)
            if usd_sale:
                snapshot["usd_sale"] = {"rate": str(rate)}

            sale = Sale.objects.create(
                tenant=tenant,
                shift=shift,
                receipt_number=receipt_number,
                sold_by=user,
                counterparty=counterparty,
                currency=currency,
                is_partner_sale=is_partner_sale,
                total_amount=Decimal('0.00'),
                payment_type=Sale.PAYMENT_MIXED if parts is not None else payment_type,
                status=status,
                b2b_target_tenant=counterparty.target_tenant if is_b2b else None,
                b2b_expires_at=b2b_expires_at,
                idempotency_key=idempotency_key,
                request_fingerprint=fingerprint,
                receipt_snapshot=snapshot,
            )

            total_amount = Decimal('0.00')
            subtotal_amount = Decimal('0.00')
            tax_amount = Decimal('0.00')

            for item in sorted_items:
                variant = item['variant']
                qty = item['quantity']
                price = item['unit_price']
                st_rec = item['stock_rec']
                (line_net, line_tax, line_total), saved = priced[variant.id]
                line_discount = discounts.line_snapshot(lines[variant.id], saved)
                line_promotion = promos.line_snapshot(promotion_effects.get(variant.id, []), promotion_saved[variant.id])

                # Reduce stock & link to sale
                try:
                    movement = StockService.apply_movement(
                        tenant=tenant,
                        product_variant=variant,
                        type='sotuv',
                        direction='out',
                        quantity=qty,
                        created_by=user,
                        sale=sale,
                        note=f"Sotuv cheki: {receipt_number}",
                    )
                except StockServiceError as err:
                    stock_qty = Decimal('0')
                    try:
                        st = Stock.objects.filter(tenant=tenant, product_variant=variant).first()
                        if st:
                            stock_qty = st.quantity
                    except Exception:
                        # The shortage is still reported, only without the amount left.
                        logger.warning("Could not read the stock left for a shortage message", exc_info=True)
                    product_label = variant_label(variant)
                    raise InsufficientStockError(
                        f"Omborda yetarli mahsulot qoldig'i yo'q: {product_label}. Omborda mavjud: {quantity_text(stock_qty)}, so'ralgan: {quantity_text(qty)}."
                    ) from err

                last_cost = (st_rec.last_cost_price if st_rec else None) or (variant.stock.last_cost_price if variant.stock else None) or Decimal('0.00')
                # Profit counts what was sold: the batches this line took, not the latest intake price.
                cost_price = BatchService.consumed_cost(movement, fallback=last_cost)
                if item['converts']:
                    # Profit is counted in the receipt's currency.
                    cost_price = cls._to_usd(cost_price, rate)

                SaleItem.objects.create(
                    tenant=tenant,
                    sale=sale,
                    product_variant=variant,
                    quantity=qty,
                    unit_price=price,
                    product_snapshot={
                        **product_snapshot(variant),
                        **({"promotion": line_promotion} if line_promotion else {}),
                        **({"discount": line_discount} if line_discount else {}),
                    },
                    cost_price=cost_price,
                    original_partner_price=cls._to_usd(variant.price_partner, rate) if item['converts'] else variant.price_partner,
                    total_price=line_total,
                    net_amount=line_net,
                    tax_amount=line_tax,
                    tax_rate=tenant.vat_rate if tenant.is_vat_payer else None,
                    status=SaleItem.STATUS_ACTIVE,
                )

                total_amount += line_total
                subtotal_amount += line_net
                tax_amount += line_tax

            sale.total_amount = total_amount
            sale.subtotal_amount = subtotal_amount
            sale.tax_amount = tax_amount
            sale.save(update_fields=['total_amount', 'subtotal_amount', 'tax_amount'])
            if parts is not None:
                try:
                    payments.check_total(parts, total_amount, currency)
                except payments.PaymentError as exc:
                    raise SaleServiceError(str(exc)) from exc

            # Bonus points (F-10): the points this receipt takes off the customer's card,
            # and what it earns from the shop's tiers. A queued desktop sale is recorded as
            # it was: it was rung up live if it used points, and the cloud works out what it
            # earned at replay, since the replica carries no tiers and no balances.
            if counterparty is not None and not is_partner_sale and not is_b2b_sale and currency == Sale.CURRENCY_UZS:
                if bonus_part and not replaying.get():
                    try:
                        bonus.check_spend(counterparty, bonus_part, total_amount, tenant=tenant)
                    except bonus.BonusError as exc:
                        raise SaleServiceError(str(exc)) from exc
                earned = bonus.apply_to_sale(sale, counterparty=counterparty, spent=bonus_part, actor=user)
                if earned:
                    sale.receipt_snapshot = {**(sale.receipt_snapshot or {}), "bonus": earned}
                    sale.save(update_fields=["receipt_snapshot"])

            # What the customer took on credit goes onto their balance.
            debt_amount = parts.get(payments.DEBT, Decimal('0.00')) if parts is not None else (
                total_amount if payment_type == Sale.PAYMENT_DEBT else Decimal('0.00')
            )
            if debt_amount:
                cp = Counterparty.objects.select_for_update().get(pk=counterparty.pk)
                # A queued desktop sale already happened at the till: the cloud records it
                # as it was (the desktop replica has no limits to check against).
                if currency == Sale.CURRENCY_UZS and not replaying.get():
                    DebtLimitService.check_sale(
                        cp, debt_amount, user=user, tenant=tenant, allow_over_limit=allow_over_limit
                    )
                set_debt_due_date(cp, debt_due_date)
                if currency == 'UZS':
                    cp.debt_balance_uzs += debt_amount
                else:
                    cp.debt_balance_usd += debt_amount
                cp.save()
                DebtService.check_threshold_and_notify(cp)

            # If B2B, notify recipient tenant owner
            if is_b2b:
                target_owner = counterparty.target_tenant.owner
                Notification.objects.create(
                    tenant=counterparty.target_tenant,
                    recipient=target_owner,
                    type=Notification.TYPE_B2B_REQUEST,
                    title="Yangi B2B tovar o'tkazmasi",
                    message=f"{tenant.name} dan {format_money(total_amount, currency)} qiymatida tovarlar yuborildi.",
                    link="/b2b",
                )

            created_sales.append(sale)

            if tenant.notify_on_sale:
                from apps.sales.tasks import notify_sale_task
                transaction.on_commit(lambda sale_id=sale.pk: notify_sale_task.delay(sale_id), robust=True)

        return created_sales
