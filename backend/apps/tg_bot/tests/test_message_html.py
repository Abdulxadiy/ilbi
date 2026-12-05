"""Names people typed reach Telegram exactly as written (audit SEC-25).

The reports used legacy Markdown, where a "*", "_" or "[" in a shop, customer
or product name broke the message. They are HTML now, and these tests read
each message the way Telegram does: only <b>, <i> and <code>, every other
"<", ">" and "&" escaped, and the typed text shown unchanged.
"""

import re
from decimal import Decimal
from html.parser import HTMLParser
from unittest.mock import patch

import pytest

from apps.cashbox.services.cashbox_service import CashboxService
from apps.cashbox.tasks import send_daily_report_for_tenant_task
from apps.inventory.services.deficit_service import DeficitService
from apps.sales.services.debt_service import DebtService
from apps.sales.tasks import notify_sale_task, send_async_telegram_message_task
from apps.tg_bot.formatting import escape_html
from apps.tg_bot.models import TelegramContact
from tests.factories import CounterpartyFactory, SaleFactory

pytestmark = pytest.mark.django_db

# Markdown and HTML both: a link, bold, italics, code, a tag and an ampersand.
TYPED = "A&B <i>x</i> *y* _z_ [w](http://evil.example) `c`"
_BARE_AMPERSAND = re.compile(r"&(?!(?:lt|gt|amp|quot);|#\d+;|#x[0-9a-fA-F]+;)")


class _TelegramHtml(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.open, self.refused, self.text = [], [], ""

    def handle_starttag(self, tag, attrs):
        if tag not in {"b", "i", "code"} or attrs:
            self.refused.append(tag)
        self.open.append(tag)

    def handle_endtag(self, tag):
        if not self.open or self.open.pop() != tag:
            self.refused.append(f"/{tag}")

    def handle_data(self, data):
        self.text += data


def shown_text(message):
    """The text Telegram shows for an HTML message; fails where Telegram would refuse it."""
    assert not _BARE_AMPERSAND.search(message)
    reader = _TelegramHtml()
    reader.feed(message)
    reader.close()
    assert reader.refused == [] and reader.open == []
    return reader.text


def test_escape_html_touches_only_what_html_reads():
    assert escape_html("O'zbek \"Do'kon\" A&B <x>") == "O'zbek \"Do'kon\" A&amp;B &lt;x&gt;"


def test_low_stock_report_shows_typed_names_as_written(tenant):
    tenant.name = TYPED
    items = [{
        "full_name": TYPED,
        "code": TYPED,
        "unit": "dona",
        "total_sold_last_month": 25.0,
        "current_stock": 2.0,
    }]

    text = shown_text(DeficitService.format_telegram_deficit_report(tenant, items))

    assert text.count(TYPED) == 3  # the shop, the product and its code


def test_debt_warning_shows_typed_names_as_written(tenant):
    tenant.name = TYPED
    counterparty = CounterpartyFactory.build(tenant=tenant, name=TYPED, phone_number="+998 90 `1`")

    text = shown_text(DebtService.format_telegram_debt_warning(counterparty, "UZS", Decimal("12000000")))

    assert text.count(TYPED) == 2
    assert "+998 90 `1`" in text


def test_daily_report_is_sent_as_html_with_typed_text_as_written(tenant, owner):
    tenant.name = TYPED
    tenant.save(update_fields=["name"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="998877")
    status = {
        "incomes": [{"source": TYPED, "note": TYPED, "amount": "1000", "currency": "UZS"}],
        "expenses": [{"category": TYPED, "note": TYPED, "amount": "500", "currency": "UZS"}],
        "total_extra_income_uzs": "1000",
        "total_expenses_uzs": "500",
    }

    with (
        patch("apps.cashbox.tasks.CashboxService.get_current_shift_status", return_value=status),
        patch("apps.cashbox.tasks.send_async_telegram_message_task.delay") as send,
    ):
        assert send_daily_report_for_tenant_task(tenant.id) is True

    chat_id, message = send.call_args.args
    assert chat_id == "998877"
    assert send.call_args.kwargs == {"parse_mode": "HTML"}
    assert shown_text(message).count(TYPED) == 5


def test_z_report_is_sent_as_html_with_typed_text_as_written(
    tenant, owner, django_capture_on_commit_callbacks
):
    tenant.name = TYPED
    tenant.save(update_fields=["name"])
    owner.first_name, owner.last_name = "Ali <&>", ""
    owner.save(update_fields=["first_name", "last_name"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="998877")
    CashboxService.record_income(
        tenant=tenant, user=owner, amount=Decimal("10000"), currency="UZS", source=TYPED, note=TYPED
    )
    CashboxService.record_expense(
        tenant=tenant, user=owner, amount=Decimal("4000"), currency="UZS", category=TYPED, note=TYPED
    )

    with (
        patch("apps.sales.tasks.send_async_telegram_message_task.delay") as send,
        django_capture_on_commit_callbacks(execute=True),
    ):
        CashboxService.close_shift(
            tenant=tenant,
            user=owner,
            actual_cash_uzs=Decimal("1000"),
            actual_cash_usd=Decimal("0"),
            discrepancy_reason=TYPED,
            staff_notes=TYPED,
        )

    chat_id, message = send.call_args.args
    assert chat_id == "998877"
    assert send.call_args.kwargs == {"parse_mode": "HTML"}
    text = shown_text(message)
    assert "Ali <&>" in text
    # The shop, the income source and note, the expense category and note,
    # the discrepancy reason and the staff note.
    assert text.count(TYPED) == 7


def test_sale_alert_goes_as_plain_text(tenant, owner):
    tenant.name = TYPED
    tenant.notify_on_sale = True
    tenant.save(update_fields=["name", "notify_on_sale"])
    TelegramContact.objects.create(phone_number=owner.phone_number, chat_id="998877")
    sale = SaleFactory(tenant=tenant)

    with patch("apps.sales.tasks.send_async_telegram_message_task.delay") as send:
        assert notify_sale_task(sale.id) is True

    assert TYPED in send.call_args.args[1]
    assert send.call_args.kwargs == {"parse_mode": None}


@pytest.mark.parametrize(
    ("kwargs", "parse_mode"),
    [({}, "Markdown"), ({"parse_mode": "HTML"}, "HTML"), ({"parse_mode": None}, None)],
)
def test_queued_message_keeps_the_parse_mode_it_was_written_in(kwargs, parse_mode):
    # A message queued before the reports turned HTML names no parse mode.
    with patch("apps.sales.tasks.send_telegram_message", return_value=True) as send:
        assert send_async_telegram_message_task("123456", "text", **kwargs) is True

    send.assert_called_once_with(chat_id="123456", text="text", parse_mode=parse_mode)
