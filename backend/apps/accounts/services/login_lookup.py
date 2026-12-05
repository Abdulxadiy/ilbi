"""One reading of what a person types into a login field (audit SEC-17).

Sign-in, its throttle, password reset and the old-password change all find
the account the same way, so none of them finds an account another misses.
"""
from django.contrib.auth import get_user_model
from django.db.models import Q

from apps.accounts.services.phone_utils import strip_phone_formatting


def find_login_user(identifier, users=None):
    """The one account a username, phone number or e-mail names, or ``None``.

    Letter case does not matter for a username, but an exact match wins (older
    accounts may differ only by case). A phone number may carry spaces or
    dashes. An e-mail address counts only when a single account has it.
    Whatever still names more than one account names none.
    """
    if users is None:
        users = get_user_model().objects.all()
    ident = (identifier or "").strip()
    if not ident:
        return None
    exact = users.filter(username=ident).first()
    if exact is not None:
        return exact
    for condition in (
        Q(username__iexact=ident),
        Q(phone_number=strip_phone_formatting(ident)),
        Q(email__iexact=ident),
    ):
        found = list(users.filter(condition)[:2])
        if len(found) == 1:
            return found[0]
        if found:
            return None
    return None


def spend_password_check_time(password):
    """Hash once even when no account matched, so the answer's timing does not tell."""
    get_user_model()().set_password(password)
