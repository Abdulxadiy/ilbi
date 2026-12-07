"""The register of sign-ins, and the rules of a sign-in made in a browser.

A browser never holds its refresh token where a script can read it: the token
travels only in an ``HttpOnly`` cookie that is sent to the sign-in endpoints
and nowhere else. The page keeps the short access token in memory, so a closed
tab keeps nothing, and a script injected into the page has no long-lived secret
to steal (audit SEC-05).

Such a sign-in also ends by itself:

* when the browser closes (the cookie has no lifetime of its own);
* when nothing renewed it for the idle limit of the account's role, even if
  the browser kept the cookie (restored tabs, a computer left on);
* after the refresh token's own lifetime, whatever happens.

The mobile and desktop apps keep their tokens in the operating system's
protected storage and lock themselves; they send the refresh token in the
request body as before and are only listed here, never ended for idling.
"""

from datetime import datetime, timedelta, timezone as dt_timezone

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import AuthSession
from apps.accounts.services import session_revocation
from apps.core.utils.client_ip import stored_client_ip

WEB_HEADER = "X-ILBI-Session"
WEB_VALUE = "web"
COOKIE = "ilbi_session"
COOKIE_PATH = "/api/v1/auth/"
CLIENT_CLAIM = "client"

# Ended sign-ins stay listed for a month: long enough to answer "who was in my account?".
HISTORY_DAYS = 30


def is_web(request) -> bool:
    """Did the site's own page ask for a browser sign-in?

    A form on another site cannot send the header, and a script there needs a
    permission this server never gives. Browsers also say where a request comes
    from: one that names another site, even a sibling subdomain, is not the
    page's, so it never reaches the cookie.
    """
    if request is None or request.headers.get(WEB_HEADER, "").strip().lower() != WEB_VALUE:
        return False
    return request.headers.get("Sec-Fetch-Site", "same-origin").strip().lower() == "same-origin"


def idle_limit(user) -> timedelta:
    minutes = (
        settings.WEB_SESSION_ADMIN_IDLE_MINUTES
        if getattr(user, "role", "") == "platform_admin"
        else settings.WEB_SESSION_IDLE_MINUTES
    )
    return timedelta(minutes=minutes)


def access_lifetime() -> timedelta:
    return timedelta(minutes=settings.WEB_ACCESS_TOKEN_MINUTES)


def _expiry(token) -> datetime:
    return datetime.fromtimestamp(token["exp"], tz=dt_timezone.utc)


def _user_agent(request) -> str:
    return (request.META.get("HTTP_USER_AGENT", "") if request is not None else "")[:300]


def open_session(refresh, user, request=None, client=AuthSession.CLIENT_APP):
    """Record a new sign-in. ``refresh`` already carries its ``sid``."""
    identifier = session_revocation.session_id(refresh)
    if identifier is None:
        return None
    now = timezone.now()
    AuthSession.objects.filter(expires_at__lt=now - timedelta(days=HISTORY_DAYS)).delete()
    return AuthSession.objects.create(
        session_id=identifier,
        user=user,
        client=client,
        token_version=user.token_version,
        created_at=now,
        last_seen_at=now,
        expires_at=_expiry(refresh),
        ip_address=stored_client_ip(request),
        user_agent=_user_agent(request),
    )


def end(session, reason, *, now=None):
    """End one sign-in: its tokens stop working at once."""
    if session.ended_at is None:
        session.ended_at = now or timezone.now()
        session.end_reason = reason
        session.save(update_fields=["ended_at", "end_reason"])
    session_revocation.revoke_id(session.session_id, session.expires_at)
    return session


def live(user):
    """The account's sign-ins that still work."""
    return AuthSession.objects.filter(
        user=user, ended_at__isnull=True, expires_at__gt=timezone.now(), token_version=user.token_version
    )


def end_others(user, keep_session_id, reason=AuthSession.END_BY_USER) -> int:
    rows = list(live(user).exclude(session_id=keep_session_id or ""))
    for row in rows:
        end(row, reason)
    return len(rows)


def close_all(user, reason) -> int:
    """Mark every sign-in of the account as ended (the caller raises ``token_version``)."""
    now = timezone.now()
    return AuthSession.objects.filter(user=user, ended_at__isnull=True).update(ended_at=now, end_reason=reason)


class SessionRefused(Exception):
    """The sign-in may not be renewed; ``code`` tells the page why."""

    def __init__(self, code, detail):
        super().__init__(detail)
        self.code = code
        self.detail = detail


def renew(token, user, request, *, web):
    """Check one renewal against the register and note that the sign-in is in use.

    Returns the session row (or ``None`` for a token older than the register).
    """
    identifier = session_revocation.session_id(token)
    is_web_token = token.get(CLIENT_CLAIM) == AuthSession.CLIENT_WEB
    if is_web_token != web:
        # A browser's token must arrive in its cookie, and nothing else may.
        raise SessionRefused("session_invalid", "Sessiya bekor qilingan. Qaytadan kiring.")
    session = AuthSession.objects.filter(session_id=identifier).first() if identifier else None
    now = timezone.now()
    if session is None:
        if web:
            raise SessionRefused("session_invalid", "Sessiya bekor qilingan. Qaytadan kiring.")
        if identifier is None:
            return None
        # Signed in before the register existed: list it from now on.
        session = AuthSession.objects.create(
            session_id=identifier,
            user=user,
            client=AuthSession.CLIENT_DESKTOP if token.get("desktop_cloud_device") else AuthSession.CLIENT_APP,
            token_version=user.token_version,
            created_at=datetime.fromtimestamp(token.get("iat", now.timestamp()), tz=dt_timezone.utc),
            last_seen_at=now,
            expires_at=_expiry(token),
            ip_address=stored_client_ip(request),
            user_agent=_user_agent(request),
        )
        return session
    if session.user_id != user.pk or session.ended_at is not None:
        raise SessionRefused("session_invalid", "Sessiya bekor qilingan. Qaytadan kiring.")
    if web and now - session.last_seen_at > idle_limit(user):
        end(session, AuthSession.END_IDLE, now=now)
        raise SessionRefused(
            "session_idle", "Uzoq vaqt harakat bo‘lmagani uchun sessiya yopildi. Qaytadan kiring."
        )
    session.last_seen_at = now
    address = stored_client_ip(request)
    fields = ["last_seen_at"]
    if address and address != session.ip_address:
        session.ip_address = address
        fields.append("ip_address")
    session.save(update_fields=fields)
    return session


def session_facts(user, refresh) -> dict:
    """What the page needs to run its own idle clock; nothing here is secret."""
    return {
        "client": AuthSession.CLIENT_WEB,
        "idle_seconds": int(idle_limit(user).total_seconds()),
        "expires_at": int(refresh["exp"]),
    }


def set_cookie(response, request, refresh):
    response.set_cookie(
        COOKIE,
        str(refresh),
        # No max_age: the browser drops it when it closes.
        secure=request.is_secure() or not settings.DEBUG,
        httponly=True,
        samesite="Strict",
        path=COOKIE_PATH,
    )
    return response


def clear_cookie(response):
    response.delete_cookie(COOKIE, path=COOKIE_PATH, samesite="Strict")
    return response


def client_kind(request, web: bool) -> str:
    """Which kind of client signs in, when the caller did not say."""
    if web:
        return AuthSession.CLIENT_WEB
    # The desktop app reaches the server through its own local service.
    if _user_agent(request).startswith("python-requests"):
        return AuthSession.CLIENT_DESKTOP
    return AuthSession.CLIENT_APP


_SYSTEMS = (
    ("Android", "Android"),
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Windows", "Windows"),
    ("Mac OS X", "macOS"),
    ("Macintosh", "macOS"),
    ("CrOS", "ChromeOS"),
    ("Linux", "Linux"),
)
_BROWSERS = (
    ("YaBrowser", "Yandex Browser"),
    ("Edg/", "Edge"),
    ("OPR/", "Opera"),
    ("SamsungBrowser", "Samsung Internet"),
    ("Firefox/", "Firefox"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
)


def describe(user_agent: str, client: str) -> str:
    """A short human name for the device, best effort."""
    text = user_agent or ""
    if client == AuthSession.CLIENT_DESKTOP:
        return "ILBI kompyuter ilovasi"
    system = next((name for mark, name in _SYSTEMS if mark in text), "")
    browser = next((name for mark, name in _BROWSERS if mark in text), "")
    if client == AuthSession.CLIENT_APP and not browser:
        if "okhttp" in text:
            return "ILBI mobil ilova (Android)"
        if "CFNetwork" in text or "Darwin" in text:
            return "ILBI mobil ilova (iPhone)"
        return f"ILBI ilovasi ({system})" if system else "ILBI ilovasi"
    parts = [part for part in (browser, system) if part]
    return " · ".join(parts) if parts else "Brauzer"


def serialize(session, current_id=None) -> dict:
    return {
        "id": session.pk,
        "client": session.client,
        "client_label": session.get_client_display(),
        "device": describe(session.user_agent, session.client),
        "ip_address": session.ip_address or "",
        "created_at": session.created_at,
        "last_seen_at": session.last_seen_at,
        "expires_at": session.expires_at,
        "current": bool(current_id) and session.session_id == current_id,
        "ended_at": session.ended_at,
        "end_reason": session.get_end_reason_display() if session.end_reason else "",
    }


def recent(user, days=HISTORY_DAYS):
    """Live sign-ins first, then the ones that ended lately."""
    since = timezone.now() - timedelta(days=days)
    return (
        AuthSession.objects.filter(user=user)
        .filter(Q(created_at__gte=since) | Q(ended_at__isnull=True, expires_at__gt=timezone.now()))
        .order_by("-last_seen_at", "-pk")
    )
