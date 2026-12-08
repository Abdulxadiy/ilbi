"""Carts emptied at the till without a sale (F-16): record each once and report it on Telegram."""

from decimal import Decimal

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.accounts.services.deputy_service import acting_name
from apps.catalog.models import ProductVariant
from apps.core.formatting import format_money
from apps.core.models import AuditAction
from apps.core.services.audit_service import AuditService
from apps.sales.models import AbandonedCart, PosSettings
from apps.sales.models.pos_settings_model import TARGET_NONE

CENT = Decimal("0.01")
MAX_LINES = 100
SHOWN_LINES = 15


class CartAlertError(Exception):
    pass


def pos_settings(tenant) -> PosSettings:
    """The shop's till settings; an unsaved row with the defaults when none was saved."""
    try:
        return PosSettings.objects.get(tenant=tenant)
    except PosSettings.DoesNotExist:
        return PosSettings(tenant=tenant)


def line_name(variant) -> str:
    product = variant.product.name
    if variant.name and variant.name.lower() != "standart" and variant.name != product:
        return f"{product} ({variant.name})"
    return product


def plain_number(value: Decimal) -> str:
    return format(value.normalize(), "f")


def alert_destinations(tenant, target) -> list[str]:
    """Telegram chats for a target, like the shop's other reports: the owner's chat and the group, never an admin."""
    from apps.tg_bot.recipients import shop_report_chats

    return shop_report_chats(tenant, target)


def cart_alert_text(cart) -> str:
    from apps.tg_bot.formatting import escape_html

    cashier = cart.cashier
    who = acting_name(cashier, cart.tenant_id, cart.created_at) if cashier else "—"
    moment = timezone.localtime(cart.created_at).strftime("%d.%m.%Y %H:%M")
    lines = [
        "🛒 <b>TO‘LOVSIZ TOZALANGAN SAVAT</b>",
        f"🏢 <b>Do‘kon:</b> {escape_html(cart.tenant.name)}",
        f"👤 <b>Kassir:</b> {escape_html(who)}",
        f"🕒 <b>Vaqt:</b> {moment}",
        f"❓ <b>Holat:</b> {escape_html(cart.get_reason_display())}",
        "",
        f"📦 <b>Tovarlar ({len(cart.items)}):</b>",
    ]
    for item in cart.items[:SHOWN_LINES]:
        lines.append(
            f"• {escape_html(item['name'])} — {item['quantity']} {escape_html(item.get('unit') or '')} × "
            f"{format_money(item['unit_price'], 'UZS')} = {format_money(item['total'], 'UZS')}"
        )
    if len(cart.items) > SHOWN_LINES:
        lines.append(f"… va yana {len(cart.items) - SHOWN_LINES} ta tovar")
    lines += ["", f"💰 <b>Jami:</b> {format_money(cart.total_uzs, 'UZS')}"]
    return "\n".join(lines)


class CartAlertService:
    @staticmethod
    def record(*, tenant, user, reason, items, client_key):
        """Record a cart emptied without a sale; returns (cart, created).

        The same key again returns the first record and reports nothing more.
        """
        existing = AbandonedCart.objects.filter(tenant=tenant, client_key=client_key).first()
        if existing is not None:
            return existing, False
        if not items or len(items) > MAX_LINES:
            raise CartAlertError(f"Savatda 1 dan {MAX_LINES} tagacha tovar bo‘lishi kerak.")
        ids = [item["product_variant_id"] for item in items]
        if len(set(ids)) != len(ids):
            raise CartAlertError("Bir tovar ro‘yxatda ikki marta kelmasligi kerak.")
        # Archived goods still count: they may have been archived after the cart was filled.
        variants = {
            variant.pk: variant
            for variant in ProductVariant.objects.select_related("product").filter(tenant=tenant, pk__in=ids)
        }
        if len(variants) != len(ids):
            raise CartAlertError("Ayrim tovarlar bu do‘konda topilmadi.")
        lines, total = [], Decimal("0")
        for item in items:
            variant = variants[item["product_variant_id"]]
            quantity = item["quantity"]
            price = item.get("unit_price")
            if price is None:
                price = variant.price_recommended or variant.price_min or Decimal("0")
            line_total = (quantity * price).quantize(CENT)
            total += line_total
            lines.append({
                "product_variant_id": variant.pk,
                "name": line_name(variant),
                "unit": variant.unit,
                "quantity": plain_number(quantity),
                "unit_price": str(Decimal(price).quantize(CENT)),
                "total": str(line_total),
            })
        target = pos_settings(tenant).cart_alert_target
        try:
            with transaction.atomic():
                cart = AbandonedCart.objects.create(
                    tenant=tenant, client_key=client_key, cashier=user, reason=reason,
                    items=lines, total_uzs=total, alert_target=target,
                )
                AuditService.log(
                    action=AuditAction.CART_CLEARED,
                    actor=user,
                    tenant=tenant,
                    target_model="AbandonedCart",
                    target_id=str(cart.pk),
                    changes={"reason": reason, "items": lines, "total_uzs": str(total), "telegram": target},
                    description=(
                        f"To‘lovsiz savat ({cart.get_reason_display().lower()}): "
                        f"{len(lines)} ta tovar, {format_money(total, 'UZS')}"
                    ),
                )
        except IntegrityError:
            # The same key arrived twice at once; the other request recorded it.
            return AbandonedCart.objects.get(tenant=tenant, client_key=client_key), False
        if target != TARGET_NONE:
            from apps.sales.tasks import send_cart_alert_task

            transaction.on_commit(lambda: send_cart_alert_task.delay(str(cart.pk)))
        return cart, True

    @staticmethod
    @transaction.atomic
    def update_settings(
        tenant, *, actor, cart_alert_target=None, max_discount_percent=None, bonus_max_spend_percent=None,
    ) -> PosSettings:
        """Change the till settings given; each change goes to the audit log."""
        row, _ = PosSettings.objects.select_for_update().get_or_create(tenant=tenant)
        changes, notes = {}, []
        if cart_alert_target is not None and cart_alert_target != row.cart_alert_target:
            changes["cart_alert_target"] = {"old": row.cart_alert_target, "new": cart_alert_target}
            row.cart_alert_target = cart_alert_target
            notes.append(f"To‘lovsiz savat xabari: {row.get_cart_alert_target_display()}")
        if max_discount_percent is not None and max_discount_percent != row.max_discount_percent:
            changes["max_discount_percent"] = {"old": str(row.max_discount_percent), "new": str(max_discount_percent)}
            row.max_discount_percent = max_discount_percent
            notes.append(f"Xodimlar uchun eng katta chegirma: {max_discount_percent.normalize():f}%")
        if bonus_max_spend_percent is not None and bonus_max_spend_percent != row.bonus_max_spend_percent:
            changes["bonus_max_spend_percent"] = {
                "old": str(row.bonus_max_spend_percent), "new": str(bonus_max_spend_percent),
            }
            row.bonus_max_spend_percent = bonus_max_spend_percent
            notes.append(f"Chekning bonus bilan to‘lanadigan ulushi: {bonus_max_spend_percent.normalize():f}%")
        if not changes:
            return row
        row.updated_by = actor
        row.save()
        AuditService.log(
            action=AuditAction.TENANT_UPDATE,
            actor=actor,
            tenant=tenant,
            target_model="PosSettings",
            target_id=str(tenant.pk),
            changes=changes,
            description="; ".join(notes),
        )
        return row
