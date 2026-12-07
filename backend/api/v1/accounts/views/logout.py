"""POST /api/v1/auth/logout/ — end one sign-in on the server."""
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import AuthSession
from apps.accounts.services import auth_sessions
from apps.accounts.services.session_revocation import revoke, session_id

__all__ = ["LogoutView"]


class LogoutSerializer(serializers.Serializer):
    refresh = serializers.CharField(max_length=4096, write_only=True, trim_whitespace=True)


class LogoutThrottle(SimpleRateThrottle):
    scope = "logout"

    def get_rate(self):
        return "30/min"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": self.get_ident(request)}


class LogoutView(APIView):
    """Ends the sign-in that the given refresh token belongs to.

    The refresh token and every access token made from it stop working at
    once; the account's other devices stay signed in. The refresh token is
    the proof, so the call needs no access token (it may already have
    expired). An unknown, expired or already ended token gets the same
    answer: there is nothing left to end, and nothing to learn.

    A browser's refresh token is in its HttpOnly cookie: the page sends no
    body, and the answer removes the cookie.
    """

    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LogoutThrottle]

    @extend_schema(request=LogoutSerializer, responses={204: None})
    def post(self, request):
        web = auth_sessions.is_web(request)
        if web:
            raw = request.COOKIES.get(auth_sessions.COOKIE, "")
        else:
            serializer = LogoutSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            raw = serializer.validated_data["refresh"]
        try:
            token = RefreshToken(raw)
            # A browser's token is accepted from its cookie only, and nothing else from there.
            if (token.get(auth_sessions.CLIENT_CLAIM) == AuthSession.CLIENT_WEB) == web:
                revoke(token)
                AuthSession.objects.filter(session_id=session_id(token) or "", ended_at__isnull=True).update(
                    ended_at=auth_sessions.timezone.now(), end_reason=AuthSession.END_SIGNED_OUT
                )
        except TokenError:
            pass
        response = Response(status=status.HTTP_204_NO_CONTENT)
        return auth_sessions.clear_cookie(response) if web else response
