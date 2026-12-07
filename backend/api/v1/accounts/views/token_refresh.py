from django.contrib.auth import get_user_model
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.exceptions import InvalidToken
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from apps.accounts.services import auth_sessions
from apps.accounts.services.demo_access_service import DemoAccessService
from apps.accounts.services.session_revocation import is_revoked
from apps.accounts.token_validation import has_current_token_version


class RevocableTokenRefreshSerializer(TokenRefreshSerializer):
    def validate(self, attrs):
        request = self.context.get("request")
        web = auth_sessions.is_web(request)
        token = RefreshToken(attrs["refresh"])
        user = get_user_model().objects.filter(pk=token.get("user_id"), is_active=True).first()
        if (
            user is None
            or DemoAccessService.is_blocked(user)
            or not has_current_token_version(token, user)
            or is_revoked(token)
        ):
            raise InvalidToken("Sessiya bekor qilingan. Qaytadan kiring.")
        from apps.accounts.services.daily_mfa import verified_at

        verified_at(token)
        if token.get("desktop_cloud_device"):
            from apps.desktop_sync.device_credentials import trusted_device_valid

            if not trusted_device_valid(user, token["desktop_cloud_device"]):
                raise InvalidToken("Qurilma ruxsati bekor qilingan.")
        try:
            auth_sessions.renew(token, user, request, web=web)
        except auth_sessions.SessionRefused as refused:
            raise AuthenticationFailed(refused.detail, code=refused.code) from refused
        if not web:
            return super().validate(attrs)
        # A browser gets a short access token and never sees the refresh token:
        # that one stays in its HttpOnly cookie.
        access = token.access_token
        access.set_exp(lifetime=auth_sessions.access_lifetime())
        return {"access": str(access), "session": auth_sessions.session_facts(user, token)}


class RevocableTokenRefreshView(TokenRefreshView):
    serializer_class = RevocableTokenRefreshSerializer

    def get_serializer(self, *args, **kwargs):
        if auth_sessions.is_web(self.request):
            # The page cannot read its refresh token; the browser sends it in the cookie.
            kwargs["data"] = {"refresh": self.request.COOKIES.get(auth_sessions.COOKIE, "")}
        return super().get_serializer(*args, **kwargs)

    def post(self, request, *args, **kwargs):
        if auth_sessions.is_web(request) and not request.COOKIES.get(auth_sessions.COOKIE):
            raise AuthenticationFailed("Avval tizimga kiring.", code="session_missing")
        return super().post(request, *args, **kwargs)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if auth_sessions.is_web(request) and response.status_code == 401:
            auth_sessions.clear_cookie(response)
        return response
