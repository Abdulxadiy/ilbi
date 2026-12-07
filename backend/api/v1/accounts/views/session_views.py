"""The account's own list of sign-ins: see every device, end any of them."""
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from apps.accounts.models import AuthSession
from apps.accounts.services import auth_sessions
from apps.accounts.services.platform_accounts import log_platform_action
from apps.core.models import AuditAction
from apps.accounts.services.session_revocation import session_id

HISTORY_ROWS = 20


class SessionWriteThrottle(SimpleRateThrottle):
    scope = "session_write"

    def get_rate(self):
        return "30/min"

    def get_cache_key(self, request, view):
        if request.method in ("GET", "HEAD", "OPTIONS") or not request.user.is_authenticated:
            return None
        return self.cache_format % {"scope": self.scope, "ident": request.user.pk}


def current_session_id(request):
    return session_id(request.auth) if request.auth is not None else None


def sessions_payload(user, current_id=None):
    """Live sign-ins, then the ones that ended in the last month."""
    live_ids = set(auth_sessions.live(user).values_list("pk", flat=True))
    rows = list(auth_sessions.recent(user)[:200])
    live, ended = [], []
    for row in rows:
        data = auth_sessions.serialize(row, current_id)
        if row.pk in live_ids:
            live.append(data)
            continue
        if row.ended_at is None:
            # Never signed out: it ran out, or the password or login changed under it.
            stale = row.token_version != user.token_version
            data["ended_at"] = row.expires_at if not stale else row.last_seen_at
            data["end_reason"] = (
                dict(AuthSession.END_CHOICES)[AuthSession.END_REPLACED] if stale else "Muddati tugadi"
            )
        ended.append(data)
    live.sort(key=lambda item: (not item["current"], -item["last_seen_at"].timestamp()))
    return {
        "sessions": live,
        "history": ended[:HISTORY_ROWS],
        "idle_minutes": int(auth_sessions.idle_limit(user).total_seconds() // 60),
    }


def _log(request, changes):
    """Signing another device out is a security act: the account's history keeps it."""
    log_platform_action(
        actor=request.user,
        action=AuditAction.SESSION_END,
        target_model="User",
        target_id=str(request.user.pk),
        changes=changes,
        request=request,
        description="Hisob egasi boshqa qurilmadagi kirishni yopdi",
    )


class MySessionsView(APIView):
    """GET /api/v1/auth/sessions/ — where this account is signed in."""

    permission_classes = [IsAuthenticated]

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def get(self, request):
        return Response(sessions_payload(request.user, current_session_id(request)))


class MySessionEndView(APIView):
    """POST /api/v1/auth/sessions/<id>/end/ — sign one of my devices out."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [SessionWriteThrottle]

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request, pk):
        # Another account's row answers exactly like a missing one.
        row = get_object_or_404(auth_sessions.live(request.user), pk=pk)
        current = current_session_id(request)
        own = row.session_id == current
        auth_sessions.end(row, AuthSession.END_SIGNED_OUT if own else AuthSession.END_BY_USER)
        if not own:
            _log(request, {"operation": "session_end", "device": auth_sessions.describe(row.user_agent, row.client)})
        return Response(sessions_payload(request.user, current))


class MySessionsEndOthersView(APIView):
    """POST /api/v1/auth/sessions/end-others/ — keep this device, sign every other one out."""

    permission_classes = [IsAuthenticated]
    throttle_classes = [SessionWriteThrottle]

    @extend_schema(request=None, responses={200: OpenApiTypes.OBJECT})
    def post(self, request):
        current = current_session_id(request)
        ended = auth_sessions.end_others(request.user, current)
        if ended:
            _log(request, {"operation": "sessions_end_others", "ended": ended})
        return Response({**sessions_payload(request.user, current), "ended": ended})
