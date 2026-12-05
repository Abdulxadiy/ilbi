"""Django's password rules, told in Uzbek (audit CODE-05).

The rules are Django's own (AUTH_PASSWORD_VALIDATORS in settings). Their
messages were shown to users in English ("This password is too common.")
because LANGUAGE_CODE is English and Django's Uzbek catalog leaves these
four messages untranslated. Only the wording changes here; a rule this
module does not know keeps Django's own message.
"""

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError

# UserAttributeSimilarityValidator names the field by its verbose name.
_SIMILAR_TO = {
    "username": "loginingizga",
    "first name": "ismingizga",
    "last name": "familiyangizga",
    "email": "elektron pochtangizga",
}


def _in_uzbek(error: ValidationError) -> str:
    params = error.params or {}
    if error.code == "password_too_short":
        return f"Parol kamida {params['min_length']} ta belgidan iborat bo‘lishi kerak."
    if error.code == "password_too_common":
        return "Bu parol juda keng tarqalgan, boshqasini tanlang."
    if error.code == "password_entirely_numeric":
        return "Parol faqat raqamlardan iborat bo‘lmasligi kerak."
    if error.code == "password_too_similar":
        field = _SIMILAR_TO.get(str(params.get("verbose_name", "")).lower(), "shaxsiy ma’lumotlaringizga")
        return f"Parol {field} juda o‘xshash."
    return " ".join(error.messages)


def password_problems(password: str, user=None) -> list[str]:
    """Why ``password`` breaks the rules, one Uzbek sentence each; empty when it passes."""
    try:
        validate_password(password, user)
    except ValidationError as exc:
        return [_in_uzbek(error) for error in exc.error_list]
    return []
