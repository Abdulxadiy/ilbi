"""Signing out ends that sign-in on the server, not only on the device.

Every sign-in has an identifier ("sid"). Its refresh token carries it, and so
does every access token made from that refresh token. Signing out records the
identifier until the refresh token would have expired; authentication and
token refresh refuse it from then on. Other devices of the same account keep
working: nothing here touches ``token_version``.
"""
from datetime import datetime, timezone as dt_timezone

from django.utils import timezone

from apps.accounts.models import RevokedSession

SESSION_CLAIM = "sid"
MAX_ID_LENGTH = 64


def start_session(refresh):
    """Give a newly created refresh token its session identifier."""
    refresh[SESSION_CLAIM] = refresh["jti"]
    return refresh


def session_id(token):
    value = token.get(SESSION_CLAIM)
    if value is None and token.get("token_type") == "refresh":
        # Signed in before sessions had identifiers: the refresh token's own id stands in.
        value = token.get("jti")
    return value if isinstance(value, str) and 0 < len(value) <= MAX_ID_LENGTH else None


def revoke_id(identifier, expires_at):
    """Refuse every token of this sign-in until its refresh token would have expired."""
    RevokedSession.objects.filter(expires_at__lt=timezone.now()).delete()
    RevokedSession.objects.update_or_create(session_id=identifier, defaults={"expires_at": expires_at})


def revoke(refresh):
    """End the sign-in this refresh token belongs to. Returns False when it names none."""
    identifier = session_id(refresh)
    if identifier is None:
        return False
    revoke_id(identifier, datetime.fromtimestamp(refresh["exp"], tz=dt_timezone.utc))
    return True


def is_revoked(token):
    identifier = session_id(token)
    return identifier is not None and RevokedSession.objects.filter(session_id=identifier).exists()
