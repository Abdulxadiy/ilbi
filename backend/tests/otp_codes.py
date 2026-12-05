"""The login codes a test sent, as the person would read them in Telegram.

Redis keeps only a keyed hash of a code (audit SEC-27), so a test can not
read the code back from Redis any more. ``remember_sent_codes`` records each
code at the moment it is stored for sending, and ``sent_code`` returns it for
as long as Redis still holds it, which is what reading Redis used to tell.
"""

from apps.accounts.services import otp_services

_sent: dict[str, str] = {}


def remember_sent_codes(monkeypatch):
    store_code = otp_services.store_code

    def remember(phone_number, code):
        _sent[phone_number] = code
        store_code(phone_number, code)

    _sent.clear()
    monkeypatch.setattr(otp_services, "store_code", remember)


def sent_code(phone_number):
    """The last code sent to this number while it is still valid, else None.

    None means no code was sent in this test, or it was used or thrown away.
    """
    code = _sent.get(phone_number)
    if code is None:
        return None
    stored = otp_services.redis_client.get(otp_services._otp_key(phone_number))
    return code if stored == otp_services._code_digest(phone_number, code) else None
