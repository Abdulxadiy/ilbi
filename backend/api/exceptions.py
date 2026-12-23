"""
api/exceptions.py — the one shape of every API error answer.

    {
        "detail": "O‘zbekcha gap, foydalanuvchiga shundayligicha ko‘rsatiladi",
        "code": "machine_code",
        "error": {"code": "...", "message": "<detail>", "details": {...} | [...] | null},
        "<field>": ["..."],
    }

Apps show ``detail`` and decide by ``code``, never by the words. ``error`` and
the top-level field keys (the same as ``error.details``) stay for app versions
already installed on phones and computers.

Raised exceptions get this shape here. A view that answers an error itself
builds it with ``error_response``; any other error answer still leaves with
``detail`` and ``code`` (``api.renderers.ApiJSONRenderer``).
"""
import re

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from rest_framework import exceptions
from rest_framework.response import Response
from rest_framework.settings import api_settings

VALIDATION_SUMMARY = "Kiritilgan ma'lumotlarda xatolik bor."
CODE = re.compile(r"[a-z][a-z0-9_]*")

# When an answer names no code of its own, its status gives one.
STATUS_CODES = {
    400: "bad_request",
    401: "authentication_failed",
    403: "permission_denied",
    404: "not_found",
    405: "method_not_allowed",
    406: "not_acceptable",
    409: "conflict",
    410: "gone",
    412: "precondition_failed",
    413: "too_large",
    415: "unsupported_media_type",
    423: "locked",
    428: "precondition_required",
    429: "throttled",
    500: "server_error",
    502: "bad_gateway",
    503: "service_unavailable",
    504: "gateway_timeout",
}
STATUS_SENTENCES = {
    401: "Tizimga qayta kiring.",
    403: "Bu amalni bajarishga ruxsatingiz yo‘q.",
    404: "So‘ralgan ma’lumot topilmadi.",
    409: "Ma’lumot boshqa joyda o‘zgargan. Yangilab, qayta urinib ko‘ring.",
    429: "So‘rovlar juda ko‘p. Birozdan keyin qayta urinib ko‘ring.",
}

# The older ``error.code`` named a family of errors, not the exact reason, and
# installed apps may still compare it, so it keeps those names.
FAMILIES = (
    ((exceptions.AuthenticationFailed, exceptions.NotAuthenticated), "authentication_error"),
    (exceptions.PermissionDenied, "permission_denied"),
    (exceptions.NotFound, "not_found"),
)


def error_body(detail, code, details=None, *, family=None, extra=None):
    """An error answer's body in the one shape (see the module docstring).

    ``extra`` holds keys some answers carry besides, such as ``retry_after_seconds``.
    """
    body = {
        "detail": str(detail),
        "code": code,
        "error": {"code": family or code, "message": str(detail), "details": details},
    }
    for key, value in {**(details if isinstance(details, dict) else {}), **(extra or {})}.items():
        body.setdefault(key, value)
    return body


def error_response(detail, code, *, status=400, details=None, headers=None, extra=None):
    """An error a view answers itself, in the same shape as a raised one."""
    return Response(error_body(detail, code, details, extra=extra), status=status, headers=headers)


def words(value):
    """The text of one message or of a list of messages, else None."""
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, (list, tuple)) and value and all(isinstance(item, str) for item in value):
        return " ".join(item.strip() for item in value if item.strip()) or None
    return None


def status_code_name(status):
    return STATUS_CODES.get(status) or ("server_error" if status >= 500 else "client_error")


def status_sentence(status):
    if status >= 500:
        return "Serverda xatolik yuz berdi. Birozdan keyin qayta urinib ko‘ring."
    return STATUS_SENTENCES.get(status, "So‘rov bajarilmadi.")


def looks_like_fields(data):
    """A bare ``{"field": ["message"]}`` body, as validation answers have."""
    return not {"detail", "message", "error", "code"} & data.keys() and any(
        isinstance(value, (list, dict)) for value in data.values()
    )


def complete_error_body(data, status):
    """Give an error body the ``detail`` and ``code`` it lacks, and change nothing it has.

    The one exception: a ``detail`` that is a list of messages becomes one sentence.
    """
    if data is None:
        data = {}
    if not isinstance(data, dict) or isinstance(data.get("detail"), str) and "code" in data:
        return data
    body = dict(data)
    legacy = data.get("error")
    fields = looks_like_fields(data)
    if "detail" in data:
        body["detail"] = words(data["detail"]) or data["detail"]
    else:
        body["detail"] = (
            words(data.get("message"))
            or (words(legacy.get("message")) if isinstance(legacy, dict) else None)
            or (words(legacy) if isinstance(legacy, str) and not CODE.fullmatch(legacy) else None)
            or (VALIDATION_SUMMARY if fields else status_sentence(status))
        )
    # A "code" that is already there stays, even a field's own error list.
    if "code" not in data:
        if isinstance(legacy, dict) and isinstance(legacy.get("code"), str):
            body["code"] = legacy["code"]
        elif isinstance(legacy, str) and CODE.fullmatch(legacy):
            body["code"] = legacy
        else:
            body["code"] = "validation_error" if fields else status_code_name(status)
    return body


def validation_sentence(data):
    """A validation error's own words when they are not about one field, else the summary."""
    if isinstance(data, dict):
        sentence = words(data.get("detail")) or words(data.get(api_settings.NON_FIELD_ERRORS_KEY))
    else:
        sentence = words(data)
    return sentence or VALIDATION_SUMMARY


def exception_code(exc, data):
    """The exact machine code of a raised exception."""
    if isinstance(data, dict) and isinstance(data.get("code"), str):
        return data["code"]  # SimpleJWT names its reason here, e.g. token_not_valid
    codes = exc.get_codes()
    return codes if isinstance(codes, str) else exc.default_code


def custom_exception_handler(exc, context):
    # Imported here, not at the top: rest_framework.views reads the renderer
    # setting while it loads, and that renderer (api.renderers) imports this
    # module. The middleware imports this module first when the production
    # server starts, so a top-level import would stop it with a circular import.
    from rest_framework.views import exception_handler

    response = exception_handler(exc, context)

    if response is None:
        from apps.inventory.services.stock_service import StockServiceError
        from apps.sales.services.sale_service import SaleServiceError
        from apps.sales.services.void_service import VoidServiceError
        if isinstance(exc, (StockServiceError, SaleServiceError, VoidServiceError)):
            return error_response(str(exc), "business_logic_error")
        if isinstance(exc, OverflowError) and str(exc) == "date value out of range":
            # A day such as 0001-01-01 reads as a date, but no period can be counted from it.
            return error_response("Sana ruxsat etilgan oraliqdan tashqarida.", "validation_error")
        # Standard Python exceptions (like ImproperlyConfigured) should bubble up
        # to allow Django's default handler or pytest.raises to catch them.
        return None

    # DRF answers these Django exceptions as its own; name them the same way.
    if isinstance(exc, Http404):
        exc = exceptions.NotFound(*exc.args)
    elif isinstance(exc, DjangoPermissionDenied):
        exc = exceptions.PermissionDenied(*exc.args)

    data = response.data
    if isinstance(exc, exceptions.ValidationError):
        # A raiser may name its own code ({"code": "telegram_chat_already_linked"}); a
        # field called "code" always comes as a list of messages, never as one word.
        own = data.get("code") if isinstance(data, dict) else None
        code = own if isinstance(own, str) and CODE.fullmatch(own) else "validation_error"
        response.data = error_body(validation_sentence(data), code, data, family="validation_error")
        return response

    family = next((name for kinds, name in FAMILIES if isinstance(exc, kinds)), exc.default_code)
    if isinstance(data, dict):
        extra = {key: value for key, value in data.items() if key not in ("detail", "code", "error")}
        sentence = words(data.get("detail"))
        details = None
    else:
        extra, sentence, details = {}, words(data), data
    response.data = error_body(
        sentence or status_sentence(response.status_code),
        exception_code(exc, data),
        details,
        family=family,
        extra=extra,
    )
    return response
