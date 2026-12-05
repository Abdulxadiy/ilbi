"""Every API error answer has one shape: a ``detail`` sentence and a ``code`` (audit CODE-04)."""

import json

import pytest
from django.http import Http404
from rest_framework import exceptions
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory
from rest_framework.views import APIView
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken

from api.exceptions import VALIDATION_SUMMARY, error_response
from apps.desktop_sync.cloud import SyncConflict
from apps.desktop_sync.worker import error_message
from apps.sales.services.sale_service import SaleServiceError


def answer(outcome):
    """What a client receives from a view that raises ``outcome`` or returns it."""

    class Example(APIView):
        # An authenticator gives refused sign-ins their 401, as on every real view.
        authentication_classes = [JWTAuthentication]
        permission_classes = []

        def get(self, request):
            if isinstance(outcome, Exception):
                raise outcome
            return outcome

    response = Example.as_view()(APIRequestFactory().get("/api/v1/example/"))
    response.render()
    return response, json.loads(response.content) if response.content else None


def test_a_field_error_says_so_once_and_names_each_field():
    response, body = answer(exceptions.ValidationError({"price": ["Narx manfiy bo‘lmasin."]}))
    assert response.status_code == 400
    assert body == {
        "detail": VALIDATION_SUMMARY,
        "code": "validation_error",
        "error": {"code": "validation_error", "message": VALIDATION_SUMMARY, "details": {"price": ["Narx manfiy bo‘lmasin."]}},
        "price": ["Narx manfiy bo‘lmasin."],
    }


@pytest.mark.parametrize(
    "raised, sentence",
    [
        ("Omborda yetarli qoldiq yo‘q.", "Omborda yetarli qoldiq yo‘q."),
        ({"detail": "Sessiya o‘zgargan. Qayta kiring."}, "Sessiya o‘zgargan. Qayta kiring."),
        ({"non_field_errors": ["Boshlanish sanasi tugashdan keyin."]}, "Boshlanish sanasi tugashdan keyin."),
    ],
)
def test_an_error_about_no_single_field_shows_its_own_words(raised, sentence):
    # Before, these answers said only "Kiritilgan ma'lumotlarda xatolik bor."
    # and the real reason was nowhere a screen would show it.
    _response, body = answer(exceptions.ValidationError(raised))
    assert body["detail"] == sentence
    assert body["error"]["message"] == sentence
    assert body["code"] == "validation_error"


def test_a_validation_error_may_name_its_own_code():
    # The Telegram bot tells a person their chat is linked elsewhere by this code.
    sentence = "Bu Telegram akkaunti boshqa raqamga ulangan."
    _response, body = answer(exceptions.ValidationError({"code": "telegram_chat_already_linked", "detail": sentence}))
    assert body["code"] == "telegram_chat_already_linked"
    assert body["detail"] == sentence
    assert body["error"]["code"] == "validation_error"


def test_a_field_named_code_keeps_its_messages_in_the_details():
    _response, body = answer(exceptions.ValidationError({"code": ["Bu kod band."]}))
    assert body["code"] == "validation_error"
    assert body["error"]["details"] == {"code": ["Bu kod band."]}


@pytest.mark.parametrize(
    "raised, status, code, family",
    [
        (exceptions.NotAuthenticated(), 401, "not_authenticated", "authentication_error"),
        (exceptions.AuthenticationFailed("Qurilma ruxsati bekor qilingan.", code="device_revoked"), 401, "device_revoked", "authentication_error"),
        (InvalidToken(), 401, "token_not_valid", "authentication_error"),
        (exceptions.PermissionDenied("Bu amalga vakolat yo‘q."), 403, "permission_denied", "permission_denied"),
        (Http404(), 404, "not_found", "not_found"),
        (exceptions.MethodNotAllowed("PATCH"), 405, "method_not_allowed", "method_not_allowed"),
    ],
)
def test_a_raised_error_names_its_exact_reason_and_keeps_the_older_family(raised, status, code, family):
    response, body = answer(raised)
    assert response.status_code == status
    assert body["code"] == code
    # Installed apps compared the family; a Django 404 used to come out as "client_error".
    assert body["error"]["code"] == family
    assert isinstance(body["detail"], str) and body["detail"] == body["error"]["message"]


def test_a_throttled_answer_keeps_its_wait():
    response, body = answer(exceptions.Throttled(wait=30))
    assert response.status_code == 429
    assert response["Retry-After"] == "30"
    assert body["code"] == "throttled"


def test_the_desktop_learns_why_the_server_refused_a_replayed_operation():
    inner = {"detail": VALIDATION_SUMMARY, "code": "validation_error", "error": {"details": {"price": ["Narx manfiy bo‘lmasin."]}}}
    response, body = answer(SyncConflict({"detail": "Server operatsiyani qabul qilmadi.", "reason": inner}))
    assert response.status_code == 409
    assert body["code"] == "sync_conflict"
    assert body["detail"] == "Server operatsiyani qabul qilmadi."
    # The handler used to drop "reason", so the cash desk only ever read
    # "Operatsiyani tekshirish kerak." instead of the field that was wrong.
    assert body["reason"]["error"]["details"] == {"price": ["Narx manfiy bo‘lmasin."]}
    assert error_message(body) == "Narx manfiy bo‘lmasin."


def test_the_desktop_shows_field_messages_rather_than_the_summary():
    _response, body = answer(exceptions.ValidationError({"price": ["Narx manfiy bo‘lmasin."]}))
    assert error_message(body) == "Narx manfiy bo‘lmasin."
    _response, body = answer(exceptions.PermissionDenied("Bu amalga vakolat yo‘q."))
    assert error_message(body) == "Bu amalga vakolat yo‘q."


def test_a_business_error_keeps_its_words():
    response, body = answer(SaleServiceError("Omborda yetarli qoldiq yo‘q."))
    assert response.status_code == 400
    assert body["detail"] == "Omborda yetarli qoldiq yo‘q."
    assert body["code"] == body["error"]["code"] == "business_logic_error"


@pytest.mark.parametrize(
    "built, status, expected",
    [
        (Response({"detail": "Faqat do‘kon egasi o‘zgartiradi."}, status=403),
         403, {"detail": "Faqat do‘kon egasi o‘zgartiradi.", "code": "permission_denied"}),
        (Response({"error": "invalid_credentials", "detail": "Login yoki parol noto‘g‘ri"}, status=401),
         401, {"error": "invalid_credentials", "detail": "Login yoki parol noto‘g‘ri", "code": "invalid_credentials"}),
        (Response({"error": {"code": "image_error", "message": "Rasmni o‘qib bo‘lmadi."}}, status=400),
         400, {"error": {"code": "image_error", "message": "Rasmni o‘qib bo‘lmadi."}, "detail": "Rasmni o‘qib bo‘lmadi.", "code": "image_error"}),
        (Response({"avatar": ["Rasm hajmi juda katta."]}, status=400),
         400, {"avatar": ["Rasm hajmi juda katta."], "detail": VALIDATION_SUMMARY, "code": "validation_error"}),
        (Response({"detail": ["Birinchi sabab.", "Ikkinchi sabab."]}, status=409),
         409, {"detail": "Birinchi sabab. Ikkinchi sabab.", "code": "conflict"}),
        (Response(status=404), 404, {"detail": "So‘ralgan ma’lumot topilmadi.", "code": "not_found"}),
        (Response({"detail": "Xizmat band."}, status=503), 503, {"detail": "Xizmat band.", "code": "service_unavailable"}),
    ],
)
def test_an_error_a_view_builds_itself_still_leaves_with_detail_and_code(built, status, expected):
    response, body = answer(built)
    assert response.status_code == status
    assert body == expected


def test_answers_that_are_not_errors_are_left_alone():
    _response, body = answer(Response({"detail": "Saqlandi."}))
    assert body == {"detail": "Saqlandi."}


def test_error_response_gives_the_same_shape_as_a_raised_error():
    message = "Joriy parol noto‘g‘ri kiritildi."
    response, body = answer(error_response(message, "wrong_current_password", details={"old_password": [message]}))
    assert response.status_code == 400
    assert body == {
        "detail": message,
        "code": "wrong_current_password",
        "error": {"code": "wrong_current_password", "message": message, "details": {"old_password": [message]}},
        "old_password": [message],
    }
