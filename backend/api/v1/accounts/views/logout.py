"""POST /api/v1/auth/logout/ — end one sign-in on the server."""
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.services.session_revocation import revoke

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
    """

    authentication_classes = []
    permission_classes = [AllowAny]
    throttle_classes = [LogoutThrottle]

    @extend_schema(request=LogoutSerializer, responses={204: None})
    def post(self, request):
        serializer = LogoutSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            revoke(RefreshToken(serializer.validated_data["refresh"]))
        except TokenError:
            pass
        return Response(status=status.HTTP_204_NO_CONTENT)
