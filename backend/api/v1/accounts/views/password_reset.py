"""Views for the one-time magic-link password setup / reset flow.

Both endpoints are intentionally *unauthenticated* — a brand-new employee who
has never set a password must be able to reach them before they can log in.

Flow
----
1. Owner/platform_admin hires a staff member and optionally supplies their
   e-mail address.  ``EmployeeHireView`` calls ``EmployeeService.hire()``,
   which delegates to ``PasswordResetService.request_password_reset()`` to
   send the first-login magic link.

2. Alternatively, an existing user who forgot their password calls
   ``POST /api/v1/auth/password-reset/request/`` with their e-mail address.

3. The user clicks the link in their inbox, which hits the frontend.  The
   frontend sends the opaque token + desired password (+ optional username for
   first-time setup) to ``POST /api/v1/auth/password-reset/confirm/``.

4. Confirm sets the password once. Invitation links can then resume Telegram
   verification until 2FA login or their original 24-hour expiry; reset links
   remain single-use.
"""

import logging

from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema

from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from api.v1.accounts.serializers import (
    ChangePasswordWithOldSerializer,
    InvitationResumeSerializer,
    PasswordResetConfirmSerializer,
    PasswordResetRequestSerializer,
)
from api.v1.accounts.views.misc import (
    get_current_telegram_contact,
    get_telegram_contact_or_error,
    send_otp_or_error,
    wait_text,
)
from apps.accounts.services import login_throttle, login_ticket_service, otp_services, password_reset_service
from apps.accounts.services.demo_access_service import DemoAccessService
from apps.accounts.services.phone_utils import mask_phone_number
from apps.core.utils.client_ip import client_bucket, client_ip

# "Precondition Required": the request was understood, the second factor is missing.
OTP_REQUIRED = 428

__all__ = [
    "PasswordResetRequestView",
    "PasswordResetConfirmView",
    "ChangePasswordWithOldView",
    "PasswordResetVerifyView",
    "PasswordResetResumeView",
]


logger = logging.getLogger(__name__)

# ``has_email`` and ``email_hint`` stay in the answer for apps built before v1.17.1; they say nothing.
RESET_ANSWER = {
    "detail": (
        "Agar bu login bo‘yicha hisobga email biriktirilgan bo‘lsa, parolni tiklash havolasi o‘sha "
        "pochtaga yuborildi. Xat kelmasa, “Spam” papkasini tekshiring. Hisobga email biriktirilmagan "
        "bo‘lsa, parolni eski parol orqali yangilang."
    ),
    "has_email": None,
    "email_hint": None,
}


class PasswordResetRequestView(APIView):
    """POST /api/v1/auth/password-reset/request/

    Accept a login (username, phone, or email) and dispatch a magic-link
    email to the associated email address if the account exists.

    Every login gets one and the same answer: a login nobody has, an account
    without an e-mail address, a letter that was just sent, one refused by the
    resend pause or by the daily limit, and one the mail server did not take.
    So the form tells nobody which logins exist, which of them have a mailbox,
    or any part of that mailbox's address (audit SEC-08). Only limits that do
    not depend on the account answer differently: requests per client address
    an hour, and the service being down. Bounded per account (letters a day).
    """

    permission_classes = [AllowAny]

    @extend_schema(request=PasswordResetRequestSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        serializer = PasswordResetRequestSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        identifier = serializer.validated_data.get("identifier") or serializer.validated_data.get("email") or ""
        ok, reason, _hint = password_reset_service.request_password_reset_with_hint(
            identifier=identifier,
            purpose="reset_password",
            client=client_bucket(client_ip(request)),
        )

        if reason == "client_limit":
            return Response(
                {"detail": "Bu qurilmadan juda ko‘p so‘rov yuborildi. Bir soatdan keyin qayta urinib ko‘ring."},
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if reason == "service_unavailable":
            return Response(
                {"detail": "Parolni tiklash xizmati hozir ishlamayapti. Keyinroq qayta urinib ko‘ring."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        if not ok and reason not in ("no_email", "cooldown", "daily_limit", "email_send_failed"):
            return Response({"detail": "So‘rovni bajarib bo‘lmadi. Loginni tekshirib, qayta urinib ko‘ring."}, status=400)
        if reason == "email_send_failed":
            # The person is told nothing different; the failed letter is the administrator's news.
            logger.error("Password reset letter could not be sent")
        return Response(RESET_ANSWER, status=status.HTTP_200_OK)


class ChangePasswordWithOldView(APIView):
    """POST /api/v1/auth/password-reset/change-with-old/

    Allows resetting password using old/current password when email is inaccessible.
    Protected against brute-force attacks via login_throttle.

    Two calls: the first (login, old_password, new_password) checks the
    password and answers 428 ``otp_required`` after sending a code through
    Telegram; the second repeats it with ``verification_code``. Nothing is
    changed before the code is accepted.
    """

    permission_classes = [AllowAny]

    @extend_schema(request=ChangePasswordWithOldSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        serializer = ChangePasswordWithOldSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        login = serializer.validated_data["login"]
        old_password = serializer.validated_data["old_password"]
        new_password = serializer.validated_data["new_password"]

        # No ticket protects this endpoint, so failures are charged to the
        # calling client only (see login_throttle).
        address = client_ip(request)
        locked, remaining = login_throttle.is_locked(login, address)
        if locked:
            return Response(
                {
                    "detail": (
                        "Ushbu hisobga kirish urinishlari ko‘payib ketgani sababli "
                        f"vaqtincha bloklandi. Iltimos, {wait_text(remaining)}dan keyin qayta urinib ko‘ring."
                    ),
                    "retry_after_seconds": remaining,
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        ok, msg, user = password_reset_service.verify_old_password(
            login=login,
            old_password=old_password,
            new_password=new_password,
        )
        if not ok:
            login_throttle.register_failure(login, address)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        # The old password is one factor only. Without the second one, whoever
        # learned the password could change it here, sign every device out and
        # lock the owner out without ever passing Telegram verification.
        # The change therefore needs exactly what signing in needs.
        if not self._second_factor_already_given(request, user):
            code = serializer.validated_data.get("verification_code")
            if not code:
                return self._ask_for_code(user)
            valid, _ = otp_services.verify_code(user.phone_number, code)
            if not valid:
                # Reaching this point required the password, so the failure
                # is charged to the whole account, as it is when signing in.
                login_throttle.register_failure(login)
                return Response(
                    {"error": "invalid_otp", "detail": "Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        ok, msg, user = password_reset_service.change_password_with_old(
            login=login,
            old_password=old_password,
            new_password=new_password,
        )
        if not ok:
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)

        # Only this client's own failures are forgotten: account-wide OTP
        # locks and ban strikes must survive a password change.
        login_throttle.clear_client(login, address)
        return Response({"detail": msg}, status=status.HTTP_200_OK)

    @staticmethod
    def _second_factor_already_given(request, user):
        """The same two exceptions signing in has: local demo accounts, and a
        browser that passed Telegram verification for this account today."""
        if DemoAccessService.enabled_for(user):
            return True
        from apps.accounts.services.daily_mfa import browser_verified_at

        return (
            browser_verified_at(request, user) is not None
            and get_current_telegram_contact(user.phone_number) is not None
        )

    @staticmethod
    def _ask_for_code(user):
        """Send the code and say so. Not a success: nothing has changed yet, and
        an app version without a code field must not report a changed password."""
        hint = mask_phone_number(user.phone_number)
        if otp_services.is_in_cooldown(user.phone_number):
            # A code went out moments ago (for example while signing in); it is still good.
            return Response(
                {
                    "error": "otp_required",
                    "detail": "Tasdiqlash kodi yaqinda Telegramga yuborilgan. O‘sha kodni kiriting.",
                    "phone_hint": hint,
                    "retry_after_seconds": otp_services.get_cooldown_remaining(user.phone_number),
                },
                status=OTP_REQUIRED,
            )
        contact, error = get_telegram_contact_or_error(user.phone_number)
        if error is not None:
            return error
        error = send_otp_or_error(user.phone_number, contact)
        if error is not None:
            return error
        return Response(
            {
                "error": "otp_required",
                "detail": (
                    "Parolni almashtirish uchun Telegramga yuborilgan 6 xonali kodni kiriting. "
                    "Kod maydoni ko‘rinmasa, ilovani yangilang yoki tizimga kirib, parolni profil orqali almashtiring."
                ),
                "phone_hint": hint,
            },
            status=OTP_REQUIRED,
        )


class PasswordResetConfirmView(APIView):
    """POST /api/v1/auth/password-reset/confirm/

    Set the password once using the link. Invitations remain resume-only.

    Optional ``username`` field: honoured only for invitation links (a new
    owner, a new employee, an ownership transfer), where it must satisfy the
    sign-in name rule. A plain password-reset link never renames the account.

    Possible error responses
    ------------------------
    400 — invalid / expired token.
    400 — username already taken by another account.
    400 — new_password too short (< 8 chars, validated by the serializer).
    """

    permission_classes = [AllowAny]

    @extend_schema(request=PasswordResetConfirmSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        serializer = PasswordResetConfirmSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        token = serializer.validated_data["token"]
        token_info = password_reset_service.peek_reset_token(token)
        is_invite = bool(token_info and token_info["purpose"] in password_reset_service.INVITE_PURPOSES)

        ok, reason, user = password_reset_service.confirm_password_reset(
            token=token,
            new_password=serializer.validated_data["new_password"],
            username=serializer.validated_data.get("username", ""),
        )

        if not ok:
            return Response({"detail": reason}, status=status.HTTP_400_BAD_REQUEST)

        ttl = password_reset_service.invitation_ttl(token) if is_invite else 0
        if is_invite and ttl == 0:
            # Defensive: do not let a setup ticket outlive its invitation.
            return Response({"detail": "Havola muddati tugadi. Yangi parol bilan kiring."}, status=400)

        return Response(
            {
                "detail": "Parol saqlandi. Telegram botga ulanishni tasdiqlang.",
                "username": user.username or user.phone_number,
                "phone_hint": mask_phone_number(user.phone_number),
                "login_ticket": login_ticket_service.create_ticket(
                    user,
                    max_ttl_seconds=ttl if ttl > 0 else None,
                    invitation_key=password_reset_service._token_key(token) if is_invite else None,
                ),
                "telegram_linked": get_current_telegram_contact(user.phone_number) is not None,
                "otp_sent": False,
            },
            status=status.HTTP_200_OK,
        )


class PasswordResetResumeView(APIView):
    """POST /auth/password-reset/resume/ — resume 2FA without resetting password."""

    permission_classes = [AllowAny]

    @extend_schema(request=InvitationResumeSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        serializer = InvitationResumeSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        token = serializer.validated_data["token"]
        user = password_reset_service.resume_invitation(token)
        ttl = password_reset_service.invitation_ttl(token)
        if user is None or ttl <= 0:
            return Response(
                {"detail": "Havola eskirgan yoki hisob allaqachon faollashtirilgan."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            "detail": "Telegram tasdiqlashni davom ettiring.",
            "username": user.username or user.phone_number,
            "phone_hint": mask_phone_number(user.phone_number),
            "login_ticket": login_ticket_service.create_ticket(
                user,
                max_ttl_seconds=ttl,
                invitation_key=password_reset_service._token_key(token),
            ),
            "telegram_linked": get_current_telegram_contact(user.phone_number) is not None,
            "otp_sent": False,
        })


class PasswordResetVerifyView(APIView):
    """POST /api/v1/auth/password-reset/verify/  {"token": "<token>"}

    Validates a password reset or onboarding setup token and returns tailored UI metadata
    (purpose, tenant_name, position, username, masked phone/email).
    Does NOT consume the token (read-only peek).

    The token is a credential, so clients send it in the body, where it is
    not written to access logs. ``GET ?token=`` keeps working for app
    versions that are already installed.
    """

    permission_classes = [AllowAny]

    @extend_schema(request=InvitationResumeSerializer, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        token = request.data.get("token", "")
        return self._inspect(token.strip() if isinstance(token, str) else "")

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return self._inspect(request.query_params.get("token", "").strip())

    def _inspect(self, token):
        if not token:
            return Response(
                {"valid": False, "detail": "Xavfsizlik tokeni kiritilmadi."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        info = password_reset_service.peek_reset_token(token)
        if not info:
            return Response(
                {
                    "valid": False,
                    "detail": "Ushbu havola eskirgan yoki undan allaqachon foydalanilgan.",
                },
                status=status.HTTP_200_OK,
            )

        return Response(info, status=status.HTTP_200_OK)

