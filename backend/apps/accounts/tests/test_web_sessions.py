"""A browser sign-in: its refresh token lives in an HttpOnly cookie and it ends by itself.

The page never reads the refresh token (audit SEC-05), the server ends a
sign-in that sat idle, and the account sees and ends its own sign-ins.
"""

from datetime import timedelta
from unittest.mock import patch

import pytest
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from api.v1.accounts.views.misc import issue_tokens
from apps.accounts.models import AuthSession, RevokedSession
from apps.accounts.services import auth_sessions, login_throttle
from apps.core.models import AuditAction, AuditLog
from apps.tg_bot.identity import current_bot_id
from apps.tg_bot.models import TelegramContact
from tests.factories import OwnerFactory, PlatformAdminFactory, StaffFactory
from tests.otp_codes import sent_code

pytestmark = pytest.mark.django_db

LOGIN = "/api/v1/auth/admin-login/"
REFRESH = "/api/v1/auth/token/refresh/"
LOGOUT = "/api/v1/auth/logout/"
PROFILE = "/api/v1/auth/me/"
SESSIONS = "/api/v1/auth/sessions/"
PASSWORD = "Synthetic-session-password-123"
WEB = {"HTTP_X_ILBI_SESSION": "web"}
CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"


@pytest.fixture(autouse=True)
def _clean(settings):
    settings.TELEGRAM_BOT_TOKEN = "123456789:web-session-synthetic"
    cache.clear()
    login_throttle.redis_client.flushdb()
    yield
    cache.clear()
    login_throttle.redis_client.flushdb()


def sign_in(user, *, web=True, client=None, agent=CHROME):
    """The real two-step sign-in; returns the client and the last answer."""
    client = client or APIClient()
    headers = {**(WEB if web else {}), "HTTP_USER_AGENT": agent}
    TelegramContact.objects.get_or_create(
        phone_number=user.phone_number, defaults={"chat_id": str(700000 + user.pk), "bot_id": current_bot_id()}
    )
    with patch("api.v1.accounts.views.misc.send_telegram_message", return_value=True):
        first = client.post(LOGIN, {"username": user.username, "password": PASSWORD}, **headers)
        if "access" in first.data:
            return client, first
        assert client.post(LOGIN + "send-otp/", {"login_ticket": first.data["login_ticket"]}, **headers).status_code == 200
        answer = client.post(
            LOGIN + "verify-otp/",
            {"login_ticket": first.data["login_ticket"], "verification_code": sent_code(user.phone_number)},
            **headers,
        )
    assert answer.status_code == 200, answer.data
    return client, answer


def bearer(access):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {access}")
    return client


class TestBrowserSignIn:
    def test_the_refresh_token_goes_to_an_httponly_cookie_and_never_into_the_answer(self):
        user = StaffFactory(password=PASSWORD)
        client, answer = sign_in(user)

        assert set(answer.data) == {"access", "session"}
        cookie = answer.cookies[auth_sessions.COOKIE]
        assert cookie["httponly"] and cookie["secure"] and cookie["samesite"] == "Strict"
        assert cookie["path"] == "/api/v1/auth/"
        assert cookie["max-age"] == "" and cookie["expires"] == "", "the browser drops it when it closes"
        assert cookie.value not in str(answer.data)

        refresh = RefreshToken(cookie.value)
        access = AccessToken(answer.data["access"])
        assert refresh["client"] == access["client"] == "web"
        assert access["sid"] == refresh["sid"]
        # A browser's access token is short: a closed tab stops counting as "in use" soon.
        assert access["exp"] - access["iat"] == 10 * 60
        assert answer.data["session"] == {"client": "web", "idle_seconds": 120 * 60, "expires_at": refresh["exp"]}
        assert bearer(answer.data["access"]).get(PROFILE).status_code == 200

    def test_the_platform_administrator_gets_the_shorter_idle_limit(self):
        _, answer = sign_in(PlatformAdminFactory(password=PASSWORD))
        assert answer.data["session"]["idle_seconds"] == 30 * 60

    def test_an_app_still_gets_both_tokens_in_the_body_and_no_cookie(self):
        user = StaffFactory(password=PASSWORD)
        _, answer = sign_in(user, web=False, agent="okhttp/4.12.0")
        assert {"access", "refresh"} <= set(answer.data) and "session" not in answer.data
        assert auth_sessions.COOKIE not in answer.cookies
        assert "client" not in RefreshToken(answer.data["refresh"]).payload
        access = AccessToken(answer.data["access"])
        assert access["exp"] - access["iat"] == 90 * 60
        row = AuthSession.objects.get(user=user)
        assert row.client == AuthSession.CLIENT_APP
        assert auth_sessions.describe(row.user_agent, row.client) == "ILBI mobil ilova (Android)"

    def test_the_sign_in_is_registered_with_its_device(self):
        user = StaffFactory(password=PASSWORD)
        _, answer = sign_in(user)
        row = AuthSession.objects.get(user=user)
        assert row.session_id == AccessToken(answer.data["access"])["sid"]
        assert row.client == AuthSession.CLIENT_WEB and row.ended_at is None
        assert row.token_version == user.token_version
        assert auth_sessions.describe(row.user_agent, row.client) == "Chrome · Windows"


class TestBrowserRenewal:
    def test_renewal_reads_the_cookie_and_returns_only_a_short_access_token(self):
        client, answer = sign_in(StaffFactory(password=PASSWORD))
        renewed = client.post(REFRESH, {}, format="json", **WEB)
        assert renewed.status_code == 200
        assert set(renewed.data) == {"access", "session"}
        access = AccessToken(renewed.data["access"])
        assert access["client"] == "web" and access["exp"] - access["iat"] == 10 * 60
        assert access["sid"] == AccessToken(answer.data["access"])["sid"]
        assert bearer(renewed.data["access"]).get(PROFILE).status_code == 200

    def test_the_cookie_alone_is_not_enough_a_page_must_send_the_header(self):
        client, _ = sign_in(StaffFactory(password=PASSWORD))
        # What another site could make the browser send: the cookie, but no custom header.
        assert client.post(REFRESH, {}, format="json").status_code == 400

    @pytest.mark.parametrize("site", ["cross-site", "same-site"])
    def test_a_request_the_browser_says_came_from_another_site_never_reaches_the_cookie(self, site):
        user = StaffFactory(password=PASSWORD)
        client, _ = sign_in(user)
        foreign = client.post(REFRESH, {}, **WEB, HTTP_SEC_FETCH_SITE=site)
        assert foreign.status_code == 400 and "access" not in foreign.data
        assert client.post(LOGOUT, {}, **WEB, HTTP_SEC_FETCH_SITE=site).status_code == 400
        assert AuthSession.objects.get(user=user).ended_at is None
        own = client.post(REFRESH, {}, **WEB, HTTP_SEC_FETCH_SITE="same-origin")
        assert own.status_code == 200 and "access" in own.data

    def test_a_browser_token_is_refused_outside_its_cookie(self):
        client, answer = sign_in(StaffFactory(password=PASSWORD))
        stolen = answer.cookies[auth_sessions.COOKIE].value
        refused = APIClient().post(REFRESH, {"refresh": stolen}, format="json")
        assert refused.status_code == 401 and refused.data["code"] == "session_invalid"
        assert "access" not in refused.data
        # The real browser is not disturbed by the attempt.
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 200

    def test_an_app_token_is_refused_inside_the_cookie(self):
        user = StaffFactory(password=PASSWORD)
        tokens = issue_tokens(user)
        client = APIClient()
        client.cookies[auth_sessions.COOKIE] = tokens["refresh"]
        refused = client.post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401 and refused.data["code"] == "session_invalid"

    def test_without_a_cookie_the_answer_says_so_and_sets_none(self):
        refused = APIClient().post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401 and refused.data["code"] == "session_missing"

    def test_a_forged_or_foreign_cookie_is_refused_and_removed(self):
        client = APIClient()
        client.cookies[auth_sessions.COOKIE] = "not.a.token"
        refused = client.post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401
        assert refused.cookies[auth_sessions.COOKIE].value == ""

    def test_an_app_keeps_renewing_with_its_token_in_the_body(self):
        _, answer = sign_in(StaffFactory(password=PASSWORD), web=False)
        renewed = APIClient().post(REFRESH, {"refresh": answer.data["refresh"]}, format="json")
        assert renewed.status_code == 200 and "session" not in renewed.data
        access = AccessToken(renewed.data["access"])
        assert access["exp"] - access["iat"] == 90 * 60


class TestIdleLimit:
    def idle(self, user, minutes):
        AuthSession.objects.filter(user=user).update(last_seen_at=timezone.now() - timedelta(minutes=minutes))

    def test_a_browser_sign_in_that_sat_idle_is_ended_on_the_server(self):
        user = StaffFactory(password=PASSWORD)
        client, answer = sign_in(user)
        self.idle(user, 121)

        refused = client.post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401 and refused.data["code"] == "session_idle"
        assert refused.cookies[auth_sessions.COOKIE].value == "", "the cookie is removed"
        row = AuthSession.objects.get(user=user)
        assert row.ended_at is not None and row.end_reason == AuthSession.END_IDLE
        # The access token that was still in the page's memory stops too.
        assert bearer(answer.data["access"]).get(PROFILE).status_code == 401
        # And it stays ended.
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 401

    def test_within_the_limit_the_sign_in_continues_and_the_clock_restarts(self):
        user = StaffFactory(password=PASSWORD)
        client, _ = sign_in(user)
        self.idle(user, 119)
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 200
        assert timezone.now() - AuthSession.objects.get(user=user).last_seen_at < timedelta(seconds=5)

    def test_the_administrators_limit_is_thirty_minutes(self):
        admin = PlatformAdminFactory(password=PASSWORD)
        client, _ = sign_in(admin)
        self.idle(admin, 29)
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 200
        self.idle(admin, 31)
        refused = client.post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401 and refused.data["code"] == "session_idle"

    def test_the_limits_follow_the_settings(self, settings):
        settings.WEB_SESSION_IDLE_MINUTES = 15
        user = StaffFactory(password=PASSWORD)
        client, answer = sign_in(user)
        assert answer.data["session"]["idle_seconds"] == 15 * 60
        self.idle(user, 16)
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 401

    def test_an_app_is_listed_but_never_ended_for_idling(self):
        user = StaffFactory(password=PASSWORD)
        _, answer = sign_in(user, web=False)
        self.idle(user, 600)
        assert APIClient().post(REFRESH, {"refresh": answer.data["refresh"]}, format="json").status_code == 200
        assert AuthSession.objects.get(user=user).ended_at is None


class TestBrowserSignOut:
    def test_signing_out_ends_the_sign_in_and_removes_the_cookie(self):
        user = StaffFactory(password=PASSWORD)
        client, answer = sign_in(user)
        out = client.post(LOGOUT, {}, format="json", **WEB)
        assert out.status_code == 204
        assert out.cookies[auth_sessions.COOKIE].value == ""
        assert bearer(answer.data["access"]).get(PROFILE).status_code == 401
        row = AuthSession.objects.get(user=user)
        assert row.end_reason == AuthSession.END_SIGNED_OUT and row.ended_at is not None
        assert RevokedSession.objects.filter(session_id=row.session_id).exists()

    def test_signing_out_without_a_cookie_is_harmless(self):
        assert APIClient().post(LOGOUT, {}, format="json", **WEB).status_code == 204

    def test_a_browser_token_in_the_body_ends_nothing(self):
        user = StaffFactory(password=PASSWORD)
        client, answer = sign_in(user)
        stolen = answer.cookies[auth_sessions.COOKIE].value
        assert APIClient().post(LOGOUT, {"refresh": stolen}, format="json").status_code == 204
        assert client.post(REFRESH, {}, format="json", **WEB).status_code == 200

    def test_an_app_signing_out_marks_its_row(self):
        user = StaffFactory(password=PASSWORD)
        _, answer = sign_in(user, web=False)
        assert APIClient().post(LOGOUT, {"refresh": answer.data["refresh"]}, format="json").status_code == 204
        assert AuthSession.objects.get(user=user).end_reason == AuthSession.END_SIGNED_OUT


class TestMySessions:
    def test_the_account_sees_its_devices_and_which_one_is_this(self):
        user = StaffFactory(password=PASSWORD)
        _, web = sign_in(user)
        _, phone = sign_in(user, web=False, agent="okhttp/4.12.0")

        data = bearer(web.data["access"]).get(SESSIONS).data
        assert data["idle_minutes"] == 120
        assert [row["current"] for row in data["sessions"]] == [True, False]
        assert [row["device"] for row in data["sessions"]] == ["Chrome · Windows", "ILBI mobil ilova (Android)"]
        assert data["history"] == []
        # Nothing that could be replayed leaves the server.
        for row in data["sessions"]:
            assert set(row) == {
                "id", "client", "client_label", "device", "ip_address", "created_at",
                "last_seen_at", "expires_at", "current", "ended_at", "end_reason",
            }
        assert bearer(phone.data["access"]).get(SESSIONS).data["sessions"][0]["device"] == "ILBI mobil ilova (Android)"

    def test_ending_another_device_stops_only_that_device(self):
        user = StaffFactory(password=PASSWORD)
        _, web = sign_in(user)
        _, phone = sign_in(user, web=False, agent="okhttp/4.12.0")
        me = bearer(web.data["access"])
        other = next(row for row in me.get(SESSIONS).data["sessions"] if not row["current"])

        answer = me.post(f"{SESSIONS}{other['id']}/end/")
        assert answer.status_code == 200
        assert [row["current"] for row in answer.data["sessions"]] == [True]
        assert answer.data["history"][0]["end_reason"] == "Egasi boshqa qurilmadan yopdi"
        assert bearer(phone.data["access"]).get(PROFILE).status_code == 401
        assert APIClient().post(REFRESH, {"refresh": phone.data["refresh"]}, format="json").status_code == 401
        assert me.get(PROFILE).status_code == 200

    def test_end_others_keeps_this_device_only(self):
        user = StaffFactory(password=PASSWORD)
        _, web = sign_in(user)
        others = [sign_in(user, web=False)[1] for _ in range(2)]
        me = bearer(web.data["access"])
        answer = me.post(f"{SESSIONS}end-others/")
        assert answer.status_code == 200 and answer.data["ended"] == 2
        assert len(answer.data["sessions"]) == 1 and answer.data["sessions"][0]["current"]
        for other in others:
            assert bearer(other.data["access"]).get(PROFILE).status_code == 401
        assert me.get(PROFILE).status_code == 200

    def test_another_accounts_sign_in_cannot_be_seen_or_ended(self):
        mine, theirs = StaffFactory(password=PASSWORD), OwnerFactory(password=PASSWORD)
        _, me = sign_in(mine)
        _, them = sign_in(theirs)
        foreign = AuthSession.objects.get(user=theirs)
        client = bearer(me.data["access"])
        assert client.post(f"{SESSIONS}{foreign.pk}/end/").status_code == 404
        assert all(row["id"] != foreign.pk for row in client.get(SESSIONS).data["sessions"])
        assert bearer(them.data["access"]).get(PROFILE).status_code == 200

    def test_a_guest_sees_nothing(self):
        assert APIClient().get(SESSIONS).status_code == 401
        assert APIClient().post(f"{SESSIONS}end-others/").status_code == 401

    def test_a_changed_password_shows_the_old_sign_ins_as_ended(self):
        user = StaffFactory(password=PASSWORD)
        sign_in(user)
        user.token_version += 1
        user.save(update_fields=["token_version"])
        tokens = issue_tokens(user)
        data = bearer(tokens["access"]).get(SESSIONS).data
        assert len(data["sessions"]) == 1
        assert data["history"][0]["end_reason"] == "Parol yoki kirish ma’lumoti o‘zgardi"


class TestSessionsInTheAuditLog:
    def test_ending_another_device_is_written_to_the_accounts_history(self):
        user = StaffFactory(password=PASSWORD)
        _, phone = sign_in(user, web=False, agent="okhttp/4.12.0")
        _, here = sign_in(user)
        other = AuthSession.objects.get(user=user, client=AuthSession.CLIENT_APP)
        assert bearer(here.data["access"]).post(f"{SESSIONS}{other.pk}/end/").status_code == 200
        row = AuditLog.objects.get(action=AuditAction.SESSION_END)
        assert row.actor == user and row.tenant is None and row.target_id == str(user.pk)
        assert row.changes == {"operation": "session_end", "device": "ILBI mobil ilova (Android)"}
        assert phone.data["refresh"] not in str(row.changes)

    def test_signing_this_device_out_is_not_an_event(self):
        user = StaffFactory(password=PASSWORD)
        _, here = sign_in(user)
        mine = AuthSession.objects.get(user=user)
        assert bearer(here.data["access"]).post(f"{SESSIONS}{mine.pk}/end/").status_code == 200
        assert bearer(here.data["access"]).post(f"{SESSIONS}end-others/").status_code == 401
        assert not AuditLog.objects.filter(action=AuditAction.SESSION_END).exists()


class TestAdministratorAndAccountSessions:
    """The platform administrator sees where an account is signed in and can sign it out everywhere."""

    REASON = "Telefoni yo‘qolgan, egasi so‘radi"

    def url(self, user, end=False):
        return f"/api/v1/platform/accounts/{user.pk}/sessions/" + ("end/" if end else "")

    def admin(self):
        admin = PlatformAdminFactory(password=PASSWORD)
        _, answer = sign_in(admin)
        return admin, bearer(answer.data["access"])

    def test_the_administrator_sees_an_accounts_devices(self):
        owner = OwnerFactory(password=PASSWORD)
        sign_in(owner)
        sign_in(owner, web=False, agent="okhttp/4.12.0")
        _, client = self.admin()
        answer = client.get(self.url(owner))
        assert answer.status_code == 200
        assert sorted(row["client"] for row in answer.data["sessions"]) == ["app", "web"]
        assert not any(row["current"] for row in answer.data["sessions"])
        assert answer.data["idle_minutes"] == 120

    def test_signing_an_account_out_everywhere_stops_every_token_and_keeps_the_account(self):
        owner = OwnerFactory(password=PASSWORD)
        browser, web = sign_in(owner)
        _, phone = sign_in(owner, web=False, agent="okhttp/4.12.0")
        _, client = self.admin()
        answer = client.post(self.url(owner, end=True), {"admin_password": PASSWORD, "reason": self.REASON})
        assert answer.status_code == 200, answer.data
        assert answer.data["ended"] == 2 and answer.data["sessions"] == []
        assert {row["end_reason"] for row in answer.data["history"]} == {"Administrator yopdi"}
        assert bearer(web.data["access"]).get(PROFILE).status_code == 401
        assert bearer(phone.data["access"]).get(PROFILE).status_code == 401
        assert browser.post(REFRESH, {}, **WEB).status_code == 401
        assert APIClient().post(REFRESH, {"refresh": phone.data["refresh"]}).status_code == 401
        owner.refresh_from_db()
        assert owner.is_active
        # The person signs in again with the password and the Telegram code.
        _, again = sign_in(owner)
        assert bearer(again.data["access"]).get(PROFILE).status_code == 200
        log = AuditLog.objects.get(action=AuditAction.SESSION_END)
        assert log.target_id == str(owner.pk) and log.changes["reason"] == self.REASON and log.changes["ended"] == 2

    def test_it_needs_the_administrators_password_and_a_reason(self):
        owner = OwnerFactory(password=PASSWORD)
        _, web = sign_in(owner)
        _, client = self.admin()
        wrong = client.post(self.url(owner, end=True), {"admin_password": "not-the-password", "reason": self.REASON})
        assert wrong.status_code == 400 and "admin_password" in wrong.data
        short = client.post(self.url(owner, end=True), {"admin_password": PASSWORD, "reason": "x"})
        assert short.status_code == 400 and "reason" in short.data
        assert bearer(web.data["access"]).get(PROFILE).status_code == 200
        assert not AuditLog.objects.filter(action=AuditAction.SESSION_END).exists()

    def test_the_administrators_own_sign_ins_are_ended_from_the_profile(self):
        admin, client = self.admin()
        answer = client.post(self.url(admin, end=True), {"admin_password": PASSWORD, "reason": self.REASON})
        assert answer.status_code == 400 and "Profil" in answer.data["detail"]
        assert client.get(self.url(admin)).data["sessions"][0]["current"] is True

    def test_an_unknown_account_is_not_found(self):
        _, client = self.admin()
        assert client.get("/api/v1/platform/accounts/987654/sessions/").status_code == 404
        answer = client.post(
            "/api/v1/platform/accounts/987654/sessions/end/", {"admin_password": PASSWORD, "reason": self.REASON}
        )
        assert answer.status_code == 404

    @pytest.mark.parametrize("factory", [OwnerFactory, StaffFactory])
    def test_a_shop_account_cannot_look_at_or_end_anyones_sign_ins(self, factory):
        victim = OwnerFactory(password=PASSWORD)
        _, victim_answer = sign_in(victim)
        user = factory(password=PASSWORD)
        _, answer = sign_in(user)
        client = bearer(answer.data["access"])
        assert client.get(self.url(victim)).status_code == 403
        assert (
            client.post(self.url(victim, end=True), {"admin_password": PASSWORD, "reason": self.REASON}).status_code
            == 403
        )
        assert APIClient().get(self.url(victim)).status_code == 401
        assert bearer(victim_answer.data["access"]).get(PROFILE).status_code == 200


class TestRegisterHousekeeping:
    def test_a_token_from_before_the_register_is_listed_from_its_next_renewal(self):
        user = StaffFactory(password=PASSWORD)
        tokens = issue_tokens(user)
        AuthSession.objects.all().delete()
        assert APIClient().post(REFRESH, {"refresh": tokens["refresh"]}, format="json").status_code == 200
        row = AuthSession.objects.get(user=user)
        assert row.client == AuthSession.CLIENT_APP and row.session_id == RefreshToken(tokens["refresh"])["sid"]

    def test_a_browser_token_without_its_row_is_refused(self):
        user = StaffFactory(password=PASSWORD)
        client, _ = sign_in(user)
        AuthSession.objects.all().delete()
        refused = client.post(REFRESH, {}, format="json", **WEB)
        assert refused.status_code == 401 and refused.data["code"] == "session_invalid"

    def test_rows_long_past_their_end_are_removed_at_the_next_sign_in(self):
        user = StaffFactory(password=PASSWORD)
        issue_tokens(user)
        AuthSession.objects.update(expires_at=timezone.now() - timedelta(days=31))
        issue_tokens(user)
        assert AuthSession.objects.count() == 1

    def test_the_desktop_apps_own_service_is_named_as_such(self, rf):
        request = rf.post(LOGIN, HTTP_USER_AGENT="python-requests/2.32.5")
        assert auth_sessions.client_kind(request, web=False) == AuthSession.CLIENT_DESKTOP
        assert auth_sessions.describe("python-requests/2.32.5", AuthSession.CLIENT_DESKTOP) == "ILBI kompyuter ilovasi"
        assert auth_sessions.describe("", AuthSession.CLIENT_WEB) == "Brauzer"
        firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
        assert auth_sessions.describe(firefox, AuthSession.CLIENT_WEB) == "Firefox · Linux"


class TestSettingsBounds:
    @pytest.mark.parametrize(
        "name,value",
        [
            ("WEB_SESSION_IDLE_MINUTES", "5"),
            ("WEB_SESSION_ADMIN_IDLE_MINUTES", "999"),
            ("WEB_ACCESS_TOKEN_MINUTES", "abc"),
        ],
    )
    def test_a_careless_environment_value_stops_the_server_instead_of_weakening_it(self, monkeypatch, name, value):
        from django.core.exceptions import ImproperlyConfigured

        from config import settings as base

        monkeypatch.setenv(name, value)
        low, high = {"WEB_SESSION_IDLE_MINUTES": (15, 720), "WEB_SESSION_ADMIN_IDLE_MINUTES": (10, 240)}.get(
            name, (2, 60)
        )
        with pytest.raises(ImproperlyConfigured):
            base._minutes(name, 30, low, high)
