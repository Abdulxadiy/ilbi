"""
Progressive login-attempt throttling for the admin-panel
(staff/owner/platform_admin) username+password+OTP login flow.

Two independent scopes run the same 5 -> 3 -> 1 escalation:

* Client scope (account + client address) — for failures anyone can cause
  without knowing a secret: a wrong password at step 1, or a wrong old
  password in the unauthenticated password change. A stranger who only
  knows a username can therefore lock out nobody but their own address;
  the real owner keeps signing in from theirs. This scope never bans.

* Account scope — for failures that already required a secret: a wrong or
  expired OTP at step 2 can only be submitted with a login ticket, and a
  ticket is issued only after the correct password (or an invitation /
  reset link). Someone guessing codes at that point holds the password,
  so the whole account is locked, and repeated day-long locks ban it.

Escalation, identical in both scopes:
    stage 0: 5 attempts -> 60 second lock
    stage 1: 3 attempts -> 1 hour lock
    stage 2: 1 attempt  -> 1 day lock; in the account scope this is one
             "strike" toward a permanent ban
- After a stage-2 (1 day) lock expires, the cycle restarts at stage 0.
- A successful login clears the account scope and the scope of the client
  that signed in. Locks earned by other addresses stay until they expire.
- Account scope only: 3 strikes (three 1-day locks in a row, with no
  successful login breaking the streak) -> the account is banned by
  setting User.is_active = False. A platform_admin lifts it through the
  unban endpoint (api/v1/accounts/views/unban.py).
- No role is exempt from this system, including platform_admin.
- Deliberately called even for a username that doesn't exist in the DB
  (see admin_login.py), so guessing usernames behaves identically to
  guessing passwords for a real one.

Callers pass ``client_ip`` for the client scope and omit it for the
account scope. ``register_success(username)`` without an address is the
administrative reset (unban, password reset): it clears every scope.
"""
import hashlib

import redis
from django.conf import settings
from django.contrib.auth import get_user_model
from django.db.models import F

from apps.accounts.services.login_lookup import find_login_user
from apps.core.utils.client_ip import client_bucket

User = get_user_model()

redis_client = (
    redis.Redis.from_url(settings.REDIS_URL, decode_responses=True)
    if getattr(settings, "REDIS_URL", None)
    else None
)

# (max_attempts, lock_seconds) per stage, in escalation order
_STAGES = [
    (5, 60),   # stage 0: 5 attempts -> 60 second lock
    (3, 3600), # stage 1: 3 attempts -> 1 hour lock
    (1, 86400) # stage 2: 1 attempt -> 1 day lock
]
_FINAL_STAGE = len(_STAGES) - 1


# Consecutive stage-2 (1 day) locks, with no successful login in
# between, before the account is permanently banned
_BAN_STRIKE_LIMIT = 3
_STRIKE_COUNTER_TTL = 60 * 60 * 24 * 7 # 7 days: must outlive the 1-day locks. TTL = Time To Live
# An abandoned escalation is forgotten after a week instead of living forever.
_STAGE_TTL = _STRIKE_COUNTER_TTL
# Index of the client scopes that hold state for a subject, so an
# administrative reset can clear them without scanning Redis.
_CLIENT_INDEX_TTL = _STRIKE_COUNTER_TTL + 86400


def _subject(identifier: str) -> str:
    identifier = identifier.strip()
    # The same account sign-in finds, so every spelling of it shares one count.
    user = find_login_user(identifier)
    if user is not None:
        return f'user:{user.pk}'
    return 'unknown:' + hashlib.sha256(identifier.casefold().encode()).hexdigest()


def _scope(subject: str, client_ip: str | None = None) -> str:
    """Redis key suffix: the bare subject is the account scope."""
    if client_ip is None:
        return subject
    return f"{subject}:client:{client_bucket(client_ip)}"


def _stage_key(username: str, client_ip: str | None = None) -> str:
    return f"admin_login:stage:{_scope(_subject(username), client_ip)}"

def _attempts_key(username: str, client_ip: str | None = None) -> str:
    return f"admin_login:attempts:{_scope(_subject(username), client_ip)}"

def _lock_key(username: str, client_ip: str | None = None) -> str:
    return f"admin_login:locked:{_scope(_subject(username), client_ip)}"

def _strikes_key(username: str) -> str:
    return f"admin_login:strikes:{_subject(username)}"

def _clients_key(subject: str) -> str:
    return f"admin_login:clients:{subject}"


def _scope_keys(scope: str) -> list[str]:
    return [f"admin_login:{part}:{scope}" for part in ("locked", "attempts", "stage", "strikes")]


def is_locked(username: str, client_ip: str | None = None) -> tuple[bool, int]:
    """
    Returns (locked, seconds_remining). Call before checking the
    password AND before checking OTP. With ``client_ip`` the caller's own
    client lock is checked in addition to the account-wide lock.
    :param username:
    :param client_ip:
    :return tuple[bool, int]:
    """
    if not redis_client:
        return False, 0
    subject = _subject(username)
    scopes = [subject] if client_ip is None else [subject, _scope(subject, client_ip)]
    remaining = 0
    for scope in scopes:
        ttl = redis_client.ttl(f"admin_login:locked:{scope}")
        if ttl and ttl > remaining:
            remaining = ttl
    return (True, remaining) if remaining > 0 else (False, 0)


def register_failure(username: str, client_ip: str | None = None) -> None:
    """Call after ANY failed login attempt.

    Pass ``client_ip`` for a failure that needs no secret (wrong password
    at step 1): it is charged to that client only and never bans. Omit it
    for a failure behind a login ticket (wrong/expired OTP at step 2): it
    is charged to the whole account and can end in a ban."""
    if not redis_client:
        return
    subject = _subject(username)
    scope = _scope(subject, client_ip)
    stage_key = f"admin_login:stage:{scope}"
    attempts_key = f"admin_login:attempts:{scope}"
    lock_key = f"admin_login:locked:{scope}"

    if client_ip is not None:
        redis_client.sadd(_clients_key(subject), scope)
        redis_client.expire(_clients_key(subject), _CLIENT_INDEX_TTL)

    stage = int(redis_client.get(stage_key) or 0)
    stage = min(stage, _FINAL_STAGE)
    max_attempts, lock_seconds = _STAGES[stage]

    attempts = redis_client.incr(attempts_key)
    if attempts == 1:
        redis_client.expire(attempts_key, lock_seconds + 60)

    if attempts < max_attempts:
        return

    redis_client.set(lock_key, "1", ex=lock_seconds)
    redis_client.delete(attempts_key)

    if stage == _FINAL_STAGE:
        redis_client.set(stage_key, 0, ex=_STAGE_TTL)
        if client_ip is not None:
            # Anyone can reach this point for any username; it must never
            # cost the real owner their account.
            return
        strikes_key = f"admin_login:strikes:{subject}"
        strikes = redis_client.incr(strikes_key)
        redis_client.expire(strikes_key, _STRIKE_COUNTER_TTL)
        if strikes >= _BAN_STRIKE_LIMIT:
            _ban_permanently(subject)
            redis_client.delete(strikes_key)
    else:
        redis_client.set(stage_key, stage + 1, ex=_STAGE_TTL)


def register_success(username: str, client_ip: str | None = None) -> None:
    """Call once login fully succeeds (correct, password AND
    correct OTP). Clears the account-wide throttle state, including
    the ban-strike streak, and the state of the client that signed in.

    Without ``client_ip`` this is the administrative reset used by unban
    and password recovery: every client scope of the account is cleared
    too."""
    if not redis_client:
        return
    subject = _subject(username)
    keys = _scope_keys(subject)
    if client_ip is None:
        index = _clients_key(subject)
        for scope in redis_client.smembers(index):
            keys.extend(_scope_keys(scope))
        keys.append(index)
    else:
        scope = _scope(subject, client_ip)
        keys.extend(_scope_keys(scope))
        redis_client.srem(_clients_key(subject), scope)
    redis_client.delete(*keys)


def clear_client(username: str, client_ip: str) -> None:
    """Forget one client's password-step failures and nothing else.

    For flows that prove the password but not the second factor: the
    account-wide OTP locks and ban strikes are deliberately left alone."""
    if not redis_client:
        return
    subject = _subject(username)
    scope = _scope(subject, client_ip)
    redis_client.srem(_clients_key(subject), scope)
    redis_client.delete(*_scope_keys(scope))


def _ban_permanently(subject: str) -> None:
    if subject.startswith('user:'):
        user_id = int(subject.split(':')[1])
        banned = User.objects.filter(pk=user_id, is_active=True).update(
            is_active=False, token_version=F('token_version') + 1,
        )
        if banned:
            # The platform administrator hears about it (security alerts).
            from apps.platform_alerts.services import account_banned

            account_banned(user_id)
