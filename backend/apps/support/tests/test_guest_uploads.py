"""
A visitor who is not signed in cannot fill the database or the operators'
Telegram through the help chat (audit SEC-04): attachments are judged by
their bytes, and what one client address may store or open in a day is
bounded.
"""
import uuid
from unittest.mock import patch

import pytest
from django.core.cache import caches
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from apps.support import quota
from apps.support.media import audio_type
from apps.support.models import Conversation, Message

pytestmark = pytest.mark.django_db

WEBM = b"\x1a\x45\xdf\xa3" + b"opus-frames" * 4
CONTAINERS = [
    (WEBM, "audio/webm", "webm"),
    (b"OggS\x00\x02" + b"\x00" * 20, "audio/ogg", "ogg"),
    (b"\x00\x00\x00\x1cftypM4A \x00\x00\x00\x00", "audio/mp4", "m4a"),
    (b"RIFF\x24\x00\x00\x00WAVEfmt ", "audio/wav", "wav"),
    (b"ID3\x04\x00\x00\x00\x00\x00\x00", "audio/mpeg", "mp3"),
    (b"\xff\xfb\x90\x00" + b"\x00" * 8, "audio/mpeg", "mp3"),
    (b"\xff\xf1\x50\x80" + b"\x00" * 8, "audio/aac", "aac"),
]
ADDRESS = "198.51.100.7"
OTHER_ADDRESS = "203.0.113.9"


@pytest.fixture(autouse=True)
def isolated_support_cache(settings):
    settings.CACHES = {
        "default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"},
        "support": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "LOCATION": "support-upload-tests"},
    }
    caches["support"].clear()
    with patch("apps.support.tasks.notify_operators.delay"):
        yield
    caches["support"].clear()


def guest(key="a", address=ADDRESS):
    client = APIClient(REMOTE_ADDR=address)
    client.credentials(HTTP_X_SUPPORT_TOKEN=key * 64)
    return client


def start(client, root="guest", **changes):
    body = {
        "name": "Visitor", "subject": "Savol", "language": "uz", "text": "Yordam kerak",
        "consent": True, "client_id": str(uuid.uuid4()),
    }
    body.update(changes)
    return client.post(f"/api/v1/support/{root}/", body, format="multipart" if "voice" in changes else "json")


def send_voice(client, pk, data, content_type="audio/webm", root="guest", **extra):
    body = {"voice": SimpleUploadedFile("voice.bin", data, content_type=content_type),
            "voice_duration": 5, "client_id": str(uuid.uuid4())}
    body.update(extra)
    return client.post(f"/api/v1/support/{root}/{pk}/messages/", body, format="multipart")


class TestVoiceContent:
    @pytest.mark.parametrize("data", [
        b"<html><script>alert(1)</script></html>",
        b"MZ\x90\x00" + b"\x00" * 60,
        b"%PDF-1.7 not audio",
        b"RIFF\x24\x00\x00\x00AVI LIST",
        b"",
    ])
    @pytest.mark.parametrize("declared", ["audio/webm", "", "application/octet-stream"])
    def test_non_audio_bytes_are_refused_whatever_type_is_declared(self, data, declared):
        client = guest()
        pk = start(client).data["id"]

        response = send_voice(client, pk, data, content_type=declared)

        assert response.status_code == 400
        assert Message.objects.filter(has_voice=True).count() == 0

    @pytest.mark.parametrize("data,media_type,extension", CONTAINERS)
    def test_each_recorder_container_is_stored_and_served_as_itself(self, data, media_type, extension):
        client = guest()
        pk = start(client).data["id"]

        sent = send_voice(client, pk, data, content_type="application/octet-stream")
        assert sent.status_code == 201
        played = client.get(f"/api/v1/support/guest/{pk}/messages/{sent.data['id']}/voice/")

        assert played.status_code == 200
        assert played["Content-Type"] == media_type
        assert played["Content-Disposition"].endswith(f'.{extension}"')
        assert played["X-Content-Type-Options"] == "nosniff"
        assert played.content == data

    def test_first_message_voice_is_checked_too(self):
        refused = start(guest(), voice=SimpleUploadedFile("v.webm", b"not audio", "audio/webm"), text="")

        assert refused.status_code == 400
        assert Conversation.objects.count() == 0

    def test_sniffer_needs_no_declared_type(self):
        assert audio_type(WEBM) == "audio/webm"
        assert audio_type(memoryview(WEBM)) == "audio/webm"
        assert audio_type(b"\xff") is None


class TestSizeAndDuration:
    def test_guest_voice_is_capped_below_the_signed_in_limit(self, owner):
        big = WEBM + b"\x00" * (quota.GUEST_VOICE_BYTES - len(WEBM) + 1)
        visitor = guest()
        pk = start(visitor).data["id"]
        refused = send_voice(visitor, pk, big)
        assert refused.status_code == 400
        assert "5 MB" in str(refused.data)

        member = APIClient()
        member.force_authenticate(owner)
        conversation = start(member, root="conversations").data["id"]
        assert send_voice(member, conversation, big, root="conversations").status_code == 201

    @pytest.mark.parametrize("seconds,status", [(3600, 201), (3601, 400), (2**40, 400), (-1, 400)])
    def test_voice_duration_is_bounded(self, seconds, status):
        client = guest()
        pk = start(client).data["id"]

        assert send_voice(client, pk, WEBM, voice_duration=seconds).status_code == status


class TestDailyAllowance:
    def test_media_bytes_are_bounded_per_address_not_per_browser_key(self, monkeypatch):
        monkeypatch.setattr(quota, "GUEST_DAILY_MEDIA_BYTES", len(WEBM) * 2)
        first = guest("a")
        pk = start(first).data["id"]
        assert send_voice(first, pk, WEBM).status_code == 201

        rotated = guest("b")
        other_pk = start(rotated).data["id"]
        assert send_voice(rotated, other_pk, WEBM).status_code == 201
        refused = send_voice(rotated, other_pk, WEBM)

        assert refused.status_code == 429
        assert "ertaga" in refused.data["error"]["message"]
        assert Message.objects.filter(has_voice=True).count() == 2
        text = rotated.post(
            f"/api/v1/support/guest/{other_pk}/messages/", {"text": "Matn", "client_id": str(uuid.uuid4())}, format="json"
        )
        assert text.status_code == 201

        elsewhere = guest("c", address=OTHER_ADDRESS)
        assert send_voice(elsewhere, start(elsewhere).data["id"], WEBM).status_code == 201

    def test_refused_upload_does_not_use_up_the_allowance(self, monkeypatch):
        monkeypatch.setattr(quota, "GUEST_DAILY_MEDIA_BYTES", len(WEBM) + 10)
        client = guest()
        pk = start(client).data["id"]

        assert send_voice(client, pk, WEBM + b"\x00" * 20).status_code == 429
        assert send_voice(client, pk, WEBM).status_code == 201

    def test_retry_of_a_stored_message_is_not_charged_twice(self, monkeypatch):
        monkeypatch.setattr(quota, "GUEST_DAILY_MEDIA_BYTES", len(WEBM))
        client = guest()
        pk = start(client).data["id"]
        client_id = str(uuid.uuid4())

        assert send_voice(client, pk, WEBM, client_id=client_id).status_code == 201
        assert send_voice(client, pk, WEBM, client_id=client_id).status_code == 200

    def test_signed_in_members_and_operators_are_not_charged(self, monkeypatch, owner):
        monkeypatch.setattr(quota, "GUEST_DAILY_MEDIA_BYTES", 1)
        member = APIClient(REMOTE_ADDR=ADDRESS)
        member.force_authenticate(owner)
        pk = start(member, root="conversations").data["id"]

        assert send_voice(member, pk, WEBM, root="conversations").status_code == 201

    def test_new_conversations_are_bounded_per_address(self, monkeypatch):
        monkeypatch.setattr(quota, "GUEST_DAILY_CONVERSATIONS", 3)
        statuses = [start(guest(key)).status_code for key in "abcd"]

        assert statuses == [201, 201, 201, 429]
        assert Conversation.objects.count() == 3
        assert start(guest("e", address=OTHER_ADDRESS)).status_code == 201

    def test_ipv6_neighbours_share_one_allowance(self, monkeypatch):
        monkeypatch.setattr(quota, "GUEST_DAILY_CONVERSATIONS", 1)

        assert start(guest("a", address="2001:db8:1:2::1")).status_code == 201
        assert start(guest("b", address="2001:db8:1:2:ffff::9")).status_code == 429
        assert start(guest("c", address="2001:db8:1:3::1")).status_code == 201


class TestRangeRequests:
    @pytest.fixture
    def voice_url(self):
        client = guest()
        pk = start(client).data["id"]
        message = send_voice(client, pk, WEBM).data["id"]
        return client, f"/api/v1/support/guest/{pk}/messages/{message}/voice/"

    @pytest.mark.parametrize("header,first,last", [
        ("bytes=0-3", 0, 3),
        ("bytes=4-", 4, len(WEBM) - 1),
        ("bytes=-5", len(WEBM) - 5, len(WEBM) - 1),
        ("bytes=10-999999", 10, len(WEBM) - 1),
    ])
    def test_a_single_range_is_served_as_partial_content(self, voice_url, header, first, last):
        client, url = voice_url

        response = client.get(url, HTTP_RANGE=header)

        assert response.status_code == 206
        assert response["Content-Range"] == f"bytes {first}-{last}/{len(WEBM)}"
        assert response["Content-Length"] == str(last - first + 1)
        assert response.content == WEBM[first:last + 1]

    @pytest.mark.parametrize("header", [f"bytes={len(WEBM)}-", "bytes=9-2", "bytes=-0"])
    def test_an_unsatisfiable_range_is_reported(self, voice_url, header):
        client, url = voice_url

        response = client.get(url, HTTP_RANGE=header)

        assert response.status_code == 416
        assert response["Content-Range"] == f"bytes */{len(WEBM)}"

    @pytest.mark.parametrize("header", ["", "bytes=-", "items=0-3", "bytes=0-1,4-5", "bytes=a-b"])
    def test_anything_else_gets_the_whole_file(self, voice_url, header):
        client, url = voice_url

        response = client.get(url, **({"HTTP_RANGE": header} if header else {}))

        assert response.status_code == 200
        assert response.content == WEBM
        assert response["Accept-Ranges"] == "bytes"
