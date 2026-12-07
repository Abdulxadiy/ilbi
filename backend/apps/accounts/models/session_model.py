from django.conf import settings
from django.db import models
from django.utils import timezone


class RevokedSession(models.Model):
    """A sign-in that was ended on purpose.

    Its tokens are refused from then on. The row is only needed until the
    refresh token would have expired by itself; older rows are removed the
    next time somebody signs out.
    """

    session_id = models.CharField(max_length=64, primary_key=True)
    expires_at = models.DateTimeField(db_index=True)

    def __str__(self):
        return self.session_id


class AuthSession(models.Model):
    """One sign-in of an account: where it came from and when it was last used.

    The row is what the account's owner (and the platform administrator) sees
    in the list of sign-ins, and what the server reads to end a browser sign-in
    that sat idle. It holds no token: ``session_id`` is the public ``sid``
    claim, useless without the signed token that carries it.
    """

    CLIENT_WEB = "web"
    CLIENT_APP = "app"
    CLIENT_DESKTOP = "desktop"
    CLIENT_CHOICES = [
        (CLIENT_WEB, "Brauzer"),
        (CLIENT_APP, "Mobil ilova"),
        (CLIENT_DESKTOP, "Kompyuter ilovasi"),
    ]

    END_SIGNED_OUT = "signed_out"
    END_IDLE = "idle"
    END_BY_USER = "ended_by_user"
    END_BY_ADMIN = "ended_by_admin"
    END_REPLACED = "credentials_changed"
    END_CHOICES = [
        (END_SIGNED_OUT, "Foydalanuvchi chiqdi"),
        (END_IDLE, "Harakatsizlik sababli yopildi"),
        (END_BY_USER, "Egasi boshqa qurilmadan yopdi"),
        (END_BY_ADMIN, "Administrator yopdi"),
        (END_REPLACED, "Parol yoki kirish ma’lumoti o‘zgardi"),
    ]

    session_id = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="auth_sessions")
    client = models.CharField(max_length=10, choices=CLIENT_CHOICES, default=CLIENT_APP)
    token_version = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(default=timezone.now)
    last_seen_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    user_agent = models.CharField(max_length=300, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    end_reason = models.CharField(max_length=24, choices=END_CHOICES, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["user", "ended_at", "expires_at"], name="auth_session_user_live"),
            models.Index(fields=["expires_at"], name="auth_session_expiry"),
        ]

    def __str__(self):
        return f"{self.user_id}:{self.client}:{self.session_id[:8]}"
