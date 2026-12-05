"""Signing out ends that sign-in on the server (audit SEC-06)."""
from datetime import timedelta

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from api.v1.accounts.views.misc import issue_tokens
from apps.accounts.models import RevokedSession
from apps.accounts.services import session_revocation

LOGOUT = "/api/v1/auth/logout/"
REFRESH = "/api/v1/auth/token/refresh/"
PROFILE = "/api/v1/auth/profile/"


@pytest.fixture(autouse=True)
def _fresh_throttle():
    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def owner(tenant):
    user = tenant.owner
    user.refresh_from_db()
    return user


def signed_in(tokens):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {tokens['access']}")
    return client


@pytest.mark.django_db
class TestLogout:
    def test_access_and_refresh_tokens_carry_the_same_session(self, owner):
        tokens = issue_tokens(owner)
        refresh = RefreshToken(tokens["refresh"])
        assert refresh["sid"] == refresh["jti"]
        assert signed_in(tokens).get(PROFILE).status_code == 200
        renewed = APIClient().post(REFRESH, {"refresh": tokens["refresh"]}, format="json")
        assert renewed.status_code == 200
        from rest_framework_simplejwt.tokens import AccessToken

        assert AccessToken(tokens["access"])["sid"] == refresh["sid"]
        assert AccessToken(renewed.data["access"])["sid"] == refresh["sid"]

    def test_signing_out_stops_the_refresh_token_and_the_access_token_at_once(self, owner):
        tokens = issue_tokens(owner)
        client = signed_in(tokens)
        assert client.get(PROFILE).status_code == 200

        response = APIClient().post(LOGOUT, {"refresh": tokens["refresh"]}, format="json")
        assert response.status_code == 204

        refused = client.get(PROFILE)
        assert refused.status_code == 401
        assert refused.data["error"]["code"] in ("token_revoked", "authentication_error")
        renewed = APIClient().post(REFRESH, {"refresh": tokens["refresh"]}, format="json")
        assert renewed.status_code == 401
        assert tokens["refresh"] not in str(renewed.data)

    def test_an_access_token_renewed_before_signing_out_stops_too(self, owner):
        tokens = issue_tokens(owner)
        renewed = APIClient().post(REFRESH, {"refresh": tokens["refresh"]}, format="json").data["access"]
        APIClient().post(LOGOUT, {"refresh": tokens["refresh"]}, format="json")
        assert signed_in({"access": renewed}).get(PROFILE).status_code == 401

    def test_other_devices_of_the_account_stay_signed_in(self, owner):
        phone, desk = issue_tokens(owner), issue_tokens(owner)
        version = owner.token_version
        APIClient().post(LOGOUT, {"refresh": phone["refresh"]}, format="json")

        assert signed_in(desk).get(PROFILE).status_code == 200
        assert APIClient().post(REFRESH, {"refresh": desk["refresh"]}, format="json").status_code == 200
        owner.refresh_from_db()
        assert owner.token_version == version

    def test_signing_in_again_works(self, owner):
        old = issue_tokens(owner)
        APIClient().post(LOGOUT, {"refresh": old["refresh"]}, format="json")
        assert signed_in(issue_tokens(owner)).get(PROFILE).status_code == 200

    def test_a_sign_in_made_before_sessions_had_identifiers_can_still_be_ended(self, owner):
        legacy = RefreshToken.for_user(owner)
        legacy["role"] = owner.role
        legacy["token_version"] = owner.token_version
        assert "sid" not in legacy
        assert APIClient().post(REFRESH, {"refresh": str(legacy)}, format="json").status_code == 200

        assert APIClient().post(LOGOUT, {"refresh": str(legacy)}, format="json").status_code == 204
        assert APIClient().post(REFRESH, {"refresh": str(legacy)}, format="json").status_code == 401

    def test_signing_out_twice_is_harmless(self, owner):
        tokens = issue_tokens(owner)
        for _ in range(2):
            assert APIClient().post(LOGOUT, {"refresh": tokens["refresh"]}, format="json").status_code == 204
        assert RevokedSession.objects.count() == 1

    @pytest.mark.parametrize("value", ["not-a-token", "a.b.c", "x" * 4096, 5])
    def test_an_unreadable_token_gets_the_same_answer_and_stores_nothing(self, owner, value):
        assert APIClient().post(LOGOUT, {"refresh": value}, format="json").status_code == 204
        assert RevokedSession.objects.count() == 0

    def test_an_access_token_cannot_end_a_session(self, owner):
        tokens = issue_tokens(owner)
        assert APIClient().post(LOGOUT, {"refresh": tokens["access"]}, format="json").status_code == 204
        assert RevokedSession.objects.count() == 0
        assert signed_in(tokens).get(PROFILE).status_code == 200

    def test_an_expired_refresh_token_stores_nothing(self, owner):
        expired = RefreshToken(issue_tokens(owner)["refresh"])
        expired.set_exp(from_time=timezone.now() - timedelta(days=3))
        assert APIClient().post(LOGOUT, {"refresh": str(expired)}, format="json").status_code == 204
        assert RevokedSession.objects.count() == 0

    @pytest.mark.parametrize("body", [{}, {"refresh": ""}, {"refresh": None}, {"refresh": ["a"]},
                                      {"refresh": {"a": 1}}, {"refresh": "x" * 4097}])
    def test_a_malformed_request_is_a_client_error(self, body):
        response = APIClient().post(LOGOUT, body, format="json")
        assert response.status_code == 400, response.data

    def test_only_post_is_served(self):
        assert APIClient().get(LOGOUT).status_code == 405

    def test_the_record_lives_as_long_as_the_refresh_token_and_old_records_are_removed(self, owner):
        RevokedSession.objects.create(session_id="finished-long-ago", expires_at=timezone.now() - timedelta(minutes=1))
        tokens = issue_tokens(owner)
        APIClient().post(LOGOUT, {"refresh": tokens["refresh"]}, format="json")

        refresh = RefreshToken(tokens["refresh"])
        record = RevokedSession.objects.get()
        assert record.session_id == refresh["sid"]
        assert int(record.expires_at.timestamp()) == refresh["exp"]

    def test_the_call_is_limited_per_address(self, owner):
        statuses = [APIClient().post(LOGOUT, {"refresh": "x"}, format="json").status_code for _ in range(31)]
        assert statuses[:30] == [204] * 30
        assert statuses[30] == 429

    def test_a_token_without_session_costs_no_lookup(self, owner, django_assert_num_queries):
        legacy = RefreshToken.for_user(owner)
        legacy["token_version"] = owner.token_version
        with django_assert_num_queries(0):
            assert session_revocation.is_revoked(legacy.access_token) is False
