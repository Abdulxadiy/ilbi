"""
E-mail addresses: one account per address for new writes, and a masked form
for safe API exposure.
"""

EMAIL_TAKEN = "Bu email boshqa hisobga biriktirilgan."


def email_taken_by_another(email: str | None, user=None) -> bool:
    """True when writing ``email`` to ``user`` would give two accounts one address.

    Setup and reset links are looked up by address, so a second account with
    the same one could receive, or lose, the other's mail. An address the
    account already holds (in any letter case) is never a conflict.
    """
    from django.contrib.auth import get_user_model

    email = (email or "").strip()
    if not email or (user is not None and (user.email or "").casefold() == email.casefold()):
        return False
    others = get_user_model().objects.filter(email__iexact=email)
    if user is not None and user.pk:
        others = others.exclude(pk=user.pk)
    return others.exists()


def mask_email(email: str) -> str:
    """
    Mask an email address for safe display in API responses without leaking the full address.

    Examples:
    'john.doe@example.com' -> 'jo***oe@example.com'
    'alice@example.com' -> 'al***ce@example.com'
    'john@gmail.com' -> 'j*n@gmail.com'
    'me@domain.uz' -> 'm*@domain.uz'
    'a@domain.uz' -> '*@domain.uz'
    """
    if not email or "@" not in email:
        return "***"

    email_clean = email.strip()
    if "@" not in email_clean:
        return "***"

    local_part, domain = email_clean.split("@", 1)
    n = len(local_part)

    if n <= 1:
        masked_local = "*"
    elif n == 2:
        masked_local = f"{local_part[0]}*"
    elif n <= 4:
        masked_local = f"{local_part[0]}*{local_part[-1]}"
    else:
        masked_local = f"{local_part[:2]}***{local_part[-2:]}"

    return f"{masked_local}@{domain}"
