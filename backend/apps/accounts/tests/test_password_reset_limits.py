"""The public "forgot password" form cannot flood a mailbox or list logins at volume (audit SEC-08)."""
import pytest
from django.core import mail
from rest_framework.test import APIClient

from apps.accounts.services import password_reset_service as service
from tests.factories import EmployeeFactory, StaffFactory, TenantFactory

pytestmark = pytest.mark.django_db

URL = "/api/v1/auth/password-reset/request/"
HOME = "203.0.113.9"
OTHER = "198.51.100.7"


@pytest.fixture(autouse=True)
def clean_redis():
    service.redis_client.flushdb()
    yield
    service.redis_client.flushdb()


def staff(**fields):
    user = StaffFactory(**fields)
    EmployeeFactory(user=user, tenant=TenantFactory(), is_active=True)
    return user


def ask(login, address=HOME):
    return APIClient().post(URL, {"login": login}, format="json", REMOTE_ADDR=address)


def allow_another_letter(user):
    service.redis_client.delete(service._cooldown_key(user.id))


class TestOneAnswerForEveryLogin:
    """The form tells nobody which logins exist, which have a mailbox, or any part of its address."""

    def test_an_unknown_login_and_an_account_without_email_look_the_same(self):
        without_email = staff(email="")
        unknown = ask("nobody-has-this-login")
        known = ask(without_email.username)

        assert unknown.status_code == known.status_code == 200
        assert unknown.data == known.data
        assert unknown.data["has_email"] is None and unknown.data["email_hint"] is None
        assert mail.outbox == []

    def test_an_account_with_email_gets_its_letter_and_the_very_same_answer(self):
        user = staff(email="alice@example.com")
        sent = ask(user.username)
        unknown = ask("nobody-has-this-login")
        assert sent.status_code == unknown.status_code == 200
        assert sent.data == unknown.data
        assert "al" not in str(sent.data.get("email_hint")) and "example.com" not in str(sent.data)
        assert [message.to for message in mail.outbox] == [["alice@example.com"]]

    def test_the_pause_the_daily_limit_and_a_failed_letter_answer_alike_too(self, monkeypatch):
        expected = ask("nobody-has-this-login").data
        paused = staff(email="paused@example.com")
        assert ask(paused.username).data == expected
        assert ask(paused.username, OTHER).data == expected  # inside the resend pause
        capped = staff(email="capped@example.com")
        service.redis_client.set(service._daily_links_key(capped.id), service.DAILY_LINKS_PER_ACCOUNT, ex=600)
        assert ask(capped.username).data == expected
        failing = staff(email="failing@example.com")
        monkeypatch.setattr(service, "send_password_reset_email", lambda *args, **kwargs: False)
        answer = ask(failing.username)
        assert answer.status_code == 200 and answer.data == expected
        assert [message.to for message in mail.outbox] == [["paused@example.com"]]

    def test_a_dismissed_employee_looks_the_same_too(self):
        user = StaffFactory(email="former@example.com")
        EmployeeFactory(user=user, tenant=TenantFactory(), is_active=False)
        assert ask(user.username).data == ask("nobody-has-this-login").data
        assert mail.outbox == []



class TestLettersPerAccount:
    def test_one_account_gets_a_bounded_number_of_letters_a_day(self):
        user = staff(email="alice@example.com")
        for _ in range(service.DAILY_LINKS_PER_ACCOUNT):
            assert ask(user.username).status_code == 200
            allow_another_letter(user)
        assert len(mail.outbox) == service.DAILY_LINKS_PER_ACCOUNT

        # The answer stays the same; the letter is simply not sent.
        assert ask(user.username, OTHER).status_code == 200
        assert len(mail.outbox) == service.DAILY_LINKS_PER_ACCOUNT
        assert 0 < service.redis_client.ttl(service._daily_links_key(user.id)) <= 86400

    def test_another_account_is_not_affected(self):
        first, second = staff(email="first@example.com"), staff(email="second@example.com")
        service.redis_client.set(service._daily_links_key(first.id), service.DAILY_LINKS_PER_ACCOUNT, ex=600)
        assert ask(first.username).status_code == 200
        assert ask(second.username).status_code == 200
        assert [message.to for message in mail.outbox] == [["second@example.com"]]

    def test_the_minute_between_letters_does_not_use_up_the_day(self):
        user = staff(email="alice@example.com")
        assert ask(user.username).status_code == 200
        for _ in range(service.DAILY_LINKS_PER_ACCOUNT + 2):
            assert ask(user.username, OTHER).status_code == 200
        assert len(mail.outbox) == 1
        assert service.redis_client.get(service._daily_links_key(user.id)) == "1"

    def test_a_letter_that_could_not_be_sent_is_not_counted(self, monkeypatch):
        user = staff(email="alice@example.com")
        monkeypatch.setattr(service, "send_password_reset_email", lambda *args, **kwargs: False)
        assert ask(user.username).status_code == 200
        assert service.redis_client.get(service._daily_links_key(user.id)) is None

    def test_invitations_sent_by_the_shop_are_not_capped_by_the_public_form(self):
        user = staff(email="alice@example.com")
        service.redis_client.set(service._daily_links_key(user.id), service.DAILY_LINKS_PER_ACCOUNT, ex=600)
        ok, reason = service.request_password_reset_for_user(user.id, purpose="new_employee")
        assert (ok, reason) == (True, "sent")
        assert len(mail.outbox) == 1


class TestRequestsPerClient:
    def test_one_address_may_only_ask_so_often_whatever_logins_it_names(self):
        for number in range(service.HOURLY_REQUESTS_PER_CLIENT):
            assert ask(f"guess-{number}").status_code == 200
        refused = ask("guess-one-more")
        assert refused.status_code == 429
        assert "soat" in refused.data["detail"]

        user = staff(email="alice@example.com")
        assert ask(user.username).status_code == 429
        assert mail.outbox == []
        assert ask(user.username, OTHER).status_code == 200

    def test_one_ipv6_subscriber_is_one_client(self):
        for number in range(service.HOURLY_REQUESTS_PER_CLIENT):
            assert ask(f"guess-{number}", f"2001:db8:1:2::{number + 1:x}").status_code == 200
        assert ask("guess-one-more", "2001:db8:1:2:ffff::9").status_code == 429
        assert ask("guess-one-more", "2001:db8:1:3::1").status_code == 200

    def test_the_counter_expires_within_the_hour_and_stores_no_address(self):
        ask("anybody")
        keys = service.redis_client.keys("pwd_reset_client:*")
        assert len(keys) == 1
        assert HOME not in keys[0]
        assert 0 < service.redis_client.ttl(keys[0]) <= 3600
