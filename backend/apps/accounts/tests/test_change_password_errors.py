"""A refused profile password change says why, with a code apps rely on (audit CODE-04)."""

import pytest
from api.v1.accounts.views.misc import issue_tokens
from rest_framework.test import APIClient
from tests.factories import StaffFactory

OLD_PASSWORD = "BeforeChangeSynthetic785!"
CHANGE_URL = "/api/v1/auth/change-password/"


@pytest.fixture
def client():
    user = StaffFactory(username="change_errors_user", password=OLD_PASSWORD)
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {issue_tokens(user)['access']}")
    return client


@pytest.mark.django_db
@pytest.mark.parametrize(
    "payload, code, field",
    [
        ({"old_password": "WrongSynthetic-111!", "new_password": "AfterChangeSynthetic936!"}, "wrong_current_password", "old_password"),
        ({"old_password": OLD_PASSWORD, "new_password": "short"}, "password_too_short", "new_password"),
        ({"old_password": OLD_PASSWORD, "new_password": "12345678901"}, "weak_password", "new_password"),
        ({"old_password": OLD_PASSWORD}, "password_required", None),
    ],
)
def test_a_refused_change_names_its_reason_and_the_field_to_fix(client, payload, code, field):
    response = client.post(CHANGE_URL, payload, format="json")
    body = response.json()
    assert response.status_code == 400
    assert body["code"] == code
    assert body["detail"] and body["detail"] == body["error"]["message"]
    if field:
        # Web and phone forms mark this field from the answer itself.
        assert body["error"]["details"][field] == body[field]
        assert all(isinstance(message, str) and message for message in body[field])
