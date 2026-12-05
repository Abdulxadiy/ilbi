"""Text for the bot's HTML messages (audit SEC-25).

Reports put names that people typed (shops, customers, products, notes)
into formatted Telegram messages. Legacy Markdown has no way to escape text
inside bold or italics, so a "*" or "_" in a name broke the whole message.
HTML has: only "&", "<" and ">" need escaping, anywhere in the text.
"""

import html


def escape_html(value) -> str:
    """Show ``value`` exactly as written inside an HTML bot message."""
    return html.escape(str(value), quote=False)
