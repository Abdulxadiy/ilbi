from apps.accounts.models import AuthSession
from apps.accounts.services import auth_sessions, otp_services
from apps.accounts.services.demo_access_service import DemoAccessService
from apps.accounts.services.session_revocation import start_session
from apps.tg_bot.identity import current_bot_id, is_private_chat_id
from apps.tg_bot.models import TelegramContact
from apps.tg_bot.services import send_telegram_message
from rest_framework import status
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.response import Response
from rest_framework_simplejwt.tokens import RefreshToken


def issue_tokens(user, *, mfa_verified_at=None, request=None, client=None):
    """
    Generate JWT access and refresh tokens with custom claims for the user.

    Tenant access is resolved from active database memberships per request;
    a tenant id in a JWT would go stale and is not authoritative.

    ``request`` names the device in the account's list of sign-ins and tells
    whether a browser asked (see ``auth_sessions``); ``client`` overrides that
    for a sign-in the server starts itself, such as a paired desktop app.
    """
    if DemoAccessService.is_blocked(user):
        raise AuthenticationFailed("Hisobga kirish ruxsat etilmagan.")
    web = client is None and auth_sessions.is_web(request)
    kind = client or auth_sessions.client_kind(request, web)
    refresh = RefreshToken.for_user(user)
    # The access tokens made from this refresh token inherit the session identifier,
    # so signing out can end exactly this sign-in.
    start_session(refresh)

    # Attach custom claims to refresh token
    refresh["role"] = user.role
    refresh["token_version"] = getattr(user, "token_version", 1)
    if web:
        refresh[auth_sessions.CLIENT_CLAIM] = AuthSession.CLIENT_WEB
    if mfa_verified_at is not None:
        from apps.accounts.services.daily_mfa import WINDOW

        refresh["mfa_verified_at"] = mfa_verified_at
        refresh["mfa_expires_at"] = mfa_verified_at + WINDOW

    # Attach custom claims to access token
    access = refresh.access_token
    access["role"] = user.role
    access["token_version"] = getattr(user, "token_version", 1)
    if web:
        access.set_exp(lifetime=auth_sessions.access_lifetime())
    auth_sessions.open_session(refresh, user, request, kind)

    return {
        "access": str(access),
        "refresh": str(refresh),
    }


def signed_in_response(request, user, *, mfa_verified_at=None, extra=None):
    """The answer to a completed sign-in.

    An app gets both tokens in the body. A browser gets the access token and
    the facts of its session; its refresh token goes into an HttpOnly cookie
    that no script can read.
    """
    tokens = issue_tokens(user, mfa_verified_at=mfa_verified_at, request=request)
    if not auth_sessions.is_web(request):
        return Response({**tokens, **(extra or {})}, status=status.HTTP_200_OK)
    refresh = RefreshToken(tokens["refresh"])
    response = Response(
        {"access": tokens["access"], "session": auth_sessions.session_facts(user, refresh), **(extra or {})},
        status=status.HTTP_200_OK,
    )
    return auth_sessions.set_cookie(response, request, refresh)


def wait_text(seconds: int) -> str:
    """A wait in the largest unit that fits, rounded up: 45 soniya, 12 daqiqa, 24 soat."""
    if seconds < 60:
        return f"{max(seconds, 1)} soniya"
    if seconds < 3600:
        return f"{-(-seconds // 60)} daqiqa"
    return f"{-(-seconds // 3600)} soat"


def get_current_telegram_contact(phone_number):
    """Only a contact registered through the configured bot counts as linked."""
    bot_id = current_bot_id()
    if not bot_id:
        return None
    contact = TelegramContact.objects.filter(phone_number=phone_number, bot_id=bot_id).first()
    return contact if contact and is_private_chat_id(contact.chat_id) else None


def _telegram_not_linked_response():
    return Response(
        {
            'error': 'telegram_contact_not_found',
            'detail': (
                "Telefon raqamingiz Telegram botdagi shaxsiy chatga ulanmagan. "
                "Iltimos, Telegramda @ilbi_bot bilan shaxsiy chatni ochib, /start bosing "
                "va telefon raqamingizni ulang."
            ),
        },
        status=status.HTTP_404_NOT_FOUND,
    )


def get_telegram_contact_or_error(phone_number):
    """
    Common for both flows (register/login): telegram_not_linked
    Removed because the check and cooldown check are the same.
    """
    contact = get_current_telegram_contact(phone_number)
    if contact is None:
        return None, _telegram_not_linked_response()

    if otp_services.is_in_cooldown(phone_number):
        remaining = otp_services.get_cooldown_remaining(phone_number)
        return None, Response(
            {
                'error': 'cooldown',
                'detail': f"Tasdiqlash kodi yaqinda yuborilgan. Yangi kod so'rash uchun {remaining} soniya kuting.",
                'retry_after_seconds': remaining,
            },
            status=status.HTTP_429_TOO_MANY_REQUESTS,
        )
    return contact, None

def send_otp_or_error(phone_number, contact):
    # Keep this final boundary safe even if a caller supplies a stale/invalid contact.
    if not is_private_chat_id(getattr(contact, "chat_id", None)):
        return _telegram_not_linked_response()

    code = otp_services.generate_code()
    otp_services.store_code(phone_number, code)

    otp_message = (
        "🔐 *ILBI* | *Tasdiqlash Kodi*\n\n"
        f"Sizning bir martalik kirish kodingiz:\n"
        f"👉 `{code}`  _(nusxalash uchun ustiga bosing)_\n\n"
        "⏱ _Kod faqat 3 daqiqa amal qiladi._\n"
        "🔒 _Xavfsizlik uchun kodni begonalarga bermang!_"
    )

    sent = send_telegram_message(
        contact.chat_id,
        otp_message,
    )
    if not sent:
        otp_services.discard_code(phone_number)
        return Response(
            {
                'error': 'telegram_send_failed',
                'detail': (
                    "Telegram bot orqali tasdiqlash kodini yuborib bo‘lmadi. "
                    "Iltimos, Telegramda @ilbi_bot ga kirib, /start bosing "
                    "va telefon raqamingizni yangilang."
                ),
            },
            status=status.HTTP_502_BAD_GATEWAY,
        )
    return None
