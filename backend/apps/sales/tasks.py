import logging
from decimal import Decimal

from celery import shared_task
from apps.core.formatting import format_money
from apps.sales import bonus, payments
from apps.sales.services.b2b_transfer_service import B2BTransferService
from apps.tg_bot.services import send_telegram_message

logger = logging.getLogger(__name__)


@shared_task(name='apps.sales.tasks.notify_due_debts_task')
def notify_due_debts_task():
    from apps.sales.services.debt_reminder_service import notify_due_debts
    return notify_due_debts()


@shared_task(name="apps.sales.tasks.auto_expire_transfers_task")
def auto_expire_transfers_task():
    """
    Periodic task: automatically expires B2B transfer requests older than 7 days.
    """
    logger.info("Starting B2B auto-expire transfers task...")
    count = B2BTransferService.auto_expire_transfers()
    logger.info(f"B2B auto-expire completed: {count} transfers expired.")
    return count


@shared_task(
    name="apps.sales.tasks.send_async_telegram_message_task",
    autoretry_for=(Exception,),
    retry_kwargs={"max_retries": 3, "countdown": 5},
)
def send_async_telegram_message_task(chat_id: str, text: str, parse_mode: str | None = "Markdown"):
    """
    Asynchronous task to send Telegram messages with automatic retry.

    The reports are HTML and say so. Markdown stays the default for messages
    queued before that, which carry no parse mode.
    """
    logger.info(f"Sending async Telegram message to {chat_id}")
    success = send_telegram_message(chat_id=chat_id, text=text, parse_mode=parse_mode)
    if not success:
        logger.warning(f"Telegram message delivery failed for {chat_id}")
        raise RuntimeError('Telegram xabari yetkazilmadi; qayta yuboriladi.')
    return success


@shared_task(name='apps.sales.tasks.notify_sale_task')
def notify_sale_task(sale_id):
    from apps.sales.models import Sale
    from apps.tg_bot.recipients import shop_report_chats
    sale = Sale.objects.select_related('tenant__owner').filter(pk=sale_id).first()
    if sale is None or not sale.tenant.notify_on_sale:
        return False
    # The owner's own chat only; never a platform admin's.
    chats = shop_report_chats(sale.tenant, "personal")
    if not chats:
        return False
    text = f"🧾 Yangi savdo: {sale.tenant.name}\nChek: {sale.receipt_number}\nSumma: {format_money(sale.total_amount, sale.currency)}\nTo‘lov: {payments.label(sale)}"
    if promotion := sale.promotion_snapshot:
        text += f"\nAksiya: {format_money(Decimal(promotion['amount']), sale.currency)}"
    if discount := sale.discount_snapshot:
        text += f"\nChegirma: {format_money(Decimal(discount['amount']), sale.currency)}"
    points = bonus.sale_snapshot(sale)
    if points.get("spent"):
        text += f"\nBonus bilan: {format_money(points['spent'], sale.currency)}"
    if points.get("earned"):
        text += f"\nBonus yig‘ildi: {format_money(points['earned'], sale.currency)}"
    # Plain text: shop names may hold characters that Markdown would read as formatting.
    send_async_telegram_message_task.delay(chats[0], text, parse_mode=None)
    return True


@shared_task(name="apps.sales.tasks.send_cart_alert_task")
def send_cart_alert_task(cart_id: str):
    """Report a till cart emptied without a sale (F-16) to the chats the shop chose."""
    from apps.sales.models import AbandonedCart
    from apps.sales.services.cart_alert_service import alert_destinations, cart_alert_text

    cart = AbandonedCart.objects.select_related("tenant__owner", "cashier").filter(pk=cart_id).first()
    if cart is None:
        return 0
    chats = alert_destinations(cart.tenant, cart.alert_target)
    if not chats:
        logger.info("No Telegram chat for the abandoned-cart alert of tenant %s", cart.tenant_id)
        return 0
    text = cart_alert_text(cart)
    for chat_id in chats:
        send_async_telegram_message_task.delay(chat_id, text, parse_mode="HTML")
    return len(chats)
