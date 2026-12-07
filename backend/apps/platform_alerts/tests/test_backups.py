"""Nightly backup results: what is stored, who hears about it, and when silence is a problem."""

import base64
import datetime
import io
import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from django.conf import settings as django_settings
from django.core.management import CommandError, call_command
from django.db import DatabaseError
from django.utils import timezone
from rest_framework.test import APIClient

from apps.platform_alerts import backups, health, kinds
from apps.platform_alerts.health import Check, state_key
from apps.platform_alerts.models import PlatformAlertSettings, PlatformAlertState
from apps.platform_alerts.recipients import alert_cache
from apps.platform_alerts.summary import daily_summary_text
from apps.platform_alerts.tasks import record_health

from .conftest import ADMIN_CHAT, messages

pytestmark = pytest.mark.django_db

MB = 1024**2
GB = 1024**3
ARCHIVE = "ilbi-data-20261206T223705Z-0123456789ab.tar.gpg"
RUN_URL = "https://github.com/example/ilbi/actions/runs/123456"
SETTINGS_URL = "/api/v1/platform/alerts/settings/"
OPS = Path(django_settings.BASE_DIR).parent / "ops"


def ok_payload(**changes):
    data = {
        "version": 1,
        "status": "ok",
        "offsite": "ok",
        "name": ARCHIVE,
        "bytes": 52 * MB,
        "sha256": "a" * 64,
        "created_at": "2026-12-06T22:37:05+00:00",
        "disk_free": 30 * GB,
        "disk_total": 80 * GB,
        "kept": 9,
        "removed": 1,
        "run_url": RUN_URL,
    }
    return {**data, **changes}


def failed_payload(detail="pg_dump: connection refused"):
    return {"version": 1, "status": "failed", "offsite": "skipped", "detail": detail, "run_url": RUN_URL}


DRILL_OK = {
    "version": 1,
    "kind": "drill",
    "status": "ok",
    "archive": ARCHIVE,
    "tables": 120,
    "seconds": 41,
    "rows": {"tenants": 3, "accounts": 12, "products": None, "sales": 40},
    "created_at": "2026-12-06T22:37:05+00:00",
}
DRILL_FAILED = {"version": 1, "kind": "drill", "status": "failed", "detail": "Tiklangan bazada juda kam jadval bor (3)."}


def record(payload):
    return backups.record(backups.parse_report(payload))


def texts(queued):
    return [text for _chat, text in messages(queued)]


def hours_ago(hours):
    return (timezone.now() - datetime.timedelta(hours=hours)).isoformat()


def store(key, **value):
    PlatformAlertState.objects.update_or_create(key=key, defaults={"value": value})


class TestParseReport:
    def test_a_good_report_is_kept_field_by_field(self):
        report = backups.parse_report({**ok_payload(), "passphrase": "never stored"})

        assert (report["kind"], report["status"], report["offsite"]) == ("backup", "ok", "ok")
        assert (report["name"], report["bytes"], report["kept"]) == (ARCHIVE, 52 * MB, 9)
        assert report["run_url"] == RUN_URL
        assert "passphrase" not in report and report["at"]

    @pytest.mark.parametrize(
        "changes",
        [
            {"version": 2},
            {"status": "maybe"},
            {"offsite": "somewhere"},
            {"name": "../../etc/passwd"},
            {"name": "ilbi-data-20261206T223705Z-0123456789ab.tar"},
            {"sha256": "z" * 64},
            {"bytes": -1},
            {"bytes": True},
            {"kept": "9"},
            {"created_at": "2026-12-06T22:37:05"},
            {"created_at": "kecha"},
        ],
    )
    def test_malformed_reports_are_refused(self, changes):
        with pytest.raises(backups.BackupReportError):
            backups.parse_report(ok_payload(**changes))

    def test_a_failed_backup_cannot_claim_an_off_server_copy(self):
        with pytest.raises(backups.BackupReportError):
            backups.parse_report({"version": 1, "status": "failed", "offsite": "ok"})

    def test_a_reason_is_one_short_line_and_foreign_links_are_dropped(self):
        report = backups.parse_report(
            {
                "version": 1,
                "status": "failed",
                "offsite": "skipped",
                "detail": "pg_dump:\x1b[31m connection\nrefused " + "x" * 400,
                "run_url": "https://evil.example/actions/runs/1",
            }
        )

        assert "\x1b" not in report["detail"] and "\n" not in report["detail"]
        assert len(report["detail"]) == backups.DETAIL_LIMIT
        assert "run_url" not in report

    def test_drill_reports(self):
        ok = backups.parse_report({**DRILL_OK, "created_at": "not a time"})
        failed = backups.parse_report(DRILL_FAILED)

        assert ok["tables"] == 120 and ok["rows"] == DRILL_OK["rows"] and ok["created_at"] is None
        assert failed["detail"].startswith("Tiklangan bazada")
        with pytest.raises(backups.BackupReportError):
            backups.parse_report({**DRILL_OK, "archive": "x"})
        with pytest.raises(backups.BackupReportError):
            backups.parse_report({**DRILL_OK, "kind": "restore"})


class TestMessages:
    def test_the_first_good_backup_is_stored_quietly(self, linked_admin, queued):
        assert record(ok_payload()) == []

        queued.assert_not_called()
        assert PlatformAlertState.objects.get(key=backups.LAST_OK_KEY).value["name"] == ARCHIVE

    def test_a_failure_and_then_the_recovery(self, linked_admin, queued):
        record(ok_payload())

        assert record(failed_payload()) == ["failed"]
        assert record(ok_payload()) == ["recovered"]
        assert record(ok_payload()) == []

        failure, recovered = texts(queued)
        assert "Zaxira nusxa olinmadi" in failure and "pg_dump: connection refused" in failure
        assert "Oxirgi muvaffaqiyatli zaxira:" in failure and "soat oldin" in failure
        assert RUN_URL in failure
        assert "Zaxira nusxa tuzaldi" in recovered and "52.0 MB" in recovered
        assert {chat for chat, _text in messages(queued)} == {ADMIN_CHAT}

    def test_a_busy_server_and_no_good_backup_yet(self, linked_admin, queued):
        record({"version": 1, "status": "busy", "offsite": "skipped"})

        (text,) = texts(queued)
        assert "band bo‘ldi" in text and "hali yo‘q" in text

    def test_an_off_server_copy_that_failed_and_its_recovery(self, linked_admin, queued):
        assert record(ok_payload(offsite="failed", offsite_detail="An error occurred (AccessDenied)")) == ["offsite-failed"]
        assert record(ok_payload()) == ["recovered"]

        warning = texts(queued)[0]
        assert "serverdan tashqariga ko‘chirilmadi" in warning and "AccessDenied" in warning

    def test_no_storage_settings_is_not_an_alarm(self, linked_admin, queued):
        assert record(ok_payload(offsite="missing")) == []
        assert record(ok_payload(offsite="missing")) == []

        queued.assert_not_called()

    def test_html_in_a_reason_is_escaped(self, linked_admin, queued):
        record(failed_payload("<b>boom</b> & co"))

        assert "&lt;b&gt;boom&lt;/b&gt; &amp; co" in texts(queued)[0]

    def test_an_admin_who_switched_backups_off_hears_nothing(self, linked_admin, queued):
        PlatformAlertSettings.objects.create(admin=linked_admin, backups=False)

        record(failed_payload())
        record(DRILL_OK)

        queued.assert_not_called()

    def test_a_report_after_the_silence_alert_says_fixed_once(self, linked_admin, queued):
        record(ok_payload())
        alert_cache().set(state_key("backup"), {"fails": 3, "alerted": True, "since": hours_ago(27)})

        assert record(ok_payload()) == ["recovered"]
        assert alert_cache().get(state_key("backup")) is None
        record_health([Check("backup", True, "oxirgisi bugun", kind=kinds.BACKUPS)])
        assert len(texts(queued)) == 1

    def test_restore_drill_messages(self, linked_admin, queued):
        assert record(DRILL_OK) == ["drill-ok"]
        assert record(DRILL_FAILED) == ["drill-failed"]

        passed, failed = texts(queued)
        assert "Tiklash sinovi o‘tdi" in passed and "120 ta jadval" in passed
        assert "do‘konlar: 3" in passed and "cheklar: 40" in passed and "tovarlar" not in passed
        assert "41 soniyada" in passed
        assert "Tiklash sinovi o‘tmadi" in failed and "juda kam jadval" in failed


class TestSilence:
    def test_not_on_a_developer_machine(self, settings):
        settings.FRONTEND_URL = "http://localhost:5173"

        assert backups.health_check() == (None, "")

    def test_waits_30_hours_for_the_first_report(self, bot):
        assert backups.health_check() == (None, "")
        assert PlatformAlertState.objects.filter(key=backups.WATCH_KEY).exists()

        store(backups.WATCH_KEY, at=hours_ago(31))
        ok, detail = backups.health_check()

        assert ok is False and "30 soatdan beri" in detail

    def test_a_report_older_than_26_hours_is_a_problem(self, bot):
        store(backups.LAST_KEY, status="ok", at=hours_ago(27), bytes=MB)

        ok, detail = backups.health_check()

        assert ok is False and "27 soatdan beri" in detail

    def test_a_fresh_good_report(self, bot):
        record(ok_payload())

        ok, detail = backups.health_check()

        assert ok is True and "52.0 MB" in detail

    def test_a_fresh_failure_is_left_to_its_own_message(self, bot):
        record(failed_payload())

        assert backups.health_check() == (None, "")

    def test_silence_is_sent_as_a_backup_message(self, linked_admin, queued):
        store(backups.LAST_KEY, status="ok", at=hours_ago(27), bytes=MB)
        PlatformAlertSettings.objects.create(admin=linked_admin, health=False)

        record_health([health.check_backup()])
        record_health([health.check_backup()])
        (text,) = texts(queued)
        assert "Muammo: Kechki zaxira nusxa" in text and "27 soatdan beri" in text

        PlatformAlertSettings.objects.filter(admin=linked_admin).update(health=True, backups=False)
        alert_cache().delete(state_key("backup"))
        record_health([health.check_backup()])
        record_health([health.check_backup()])
        assert len(texts(queued)) == 1

    def test_the_check_survives_a_database_error(self, bot):
        with patch("apps.platform_alerts.backups.health_check", side_effect=DatabaseError):
            check = health.check_backup()

        assert (check.name, check.ok, check.kind) == ("backup", None, kinds.BACKUPS)

    def test_it_runs_with_the_other_checks(self, bot):
        with (
            patch("apps.platform_alerts.health.check_database", return_value=Check("database", True)),
            patch("apps.platform_alerts.health.check_cache", return_value=Check("cache", True)),
            patch("apps.platform_alerts.health.check_queue", return_value=Check("queue", True)),
            patch("apps.platform_alerts.health.site_checks", return_value=[]),
            patch("apps.platform_alerts.health.check_disk", return_value=Check("disk", True)),
        ):
            names = [check.name for check in health.run_checks()]

        assert names[-1] == "backup"


class TestSummaryAndSettings:
    def test_summary_lines(self, bot):
        assert backups.summary_lines() == ["• Zaxira: hali ma’lumot kelmagan"]

        record(ok_payload(offsite="missing"))
        (line,) = backups.summary_lines()
        assert "52.0 MB" in line and "serverdan tashqari nusxa: sozlanmagan" in line

        record(failed_payload())
        record(DRILL_OK)
        last, drill = backups.summary_lines()
        assert "oxirgi urinish xato" in last and "oxirgi muvaffaqiyatli:" in last
        assert drill.startswith("• Tiklash sinovi:") and drill.endswith("o‘tdi")

    def test_the_daily_summary_has_the_backup_line(self, linked_admin):
        record(ok_payload())

        assert "• Zaxira: " in daily_summary_text()

    def test_the_settings_page_gets_the_backup_state_without_the_checksum(self, linked_admin):
        record(ok_payload(offsite="failed", offsite_detail="AccessDenied"))
        client = APIClient()
        client.force_authenticate(user=linked_admin)

        data = client.get(SETTINGS_URL).data

        assert data["backups"] is True
        assert data["backup"]["last"]["offsite"] == "failed"
        assert data["backup"]["last"]["offsite_detail"] == "AccessDenied"
        assert data["backup"]["last_ok"]["name"] == ARCHIVE
        assert "sha256" not in data["backup"]["last"]
        assert data["backup"]["drill"] is None and data["backup"]["stale_hours"] == backups.STALE_HOURS

    def test_the_switch_is_saved_and_an_older_page_keeps_it(self, linked_admin):
        client = APIClient()
        client.force_authenticate(user=linked_admin)
        body = {
            "target": "personal",
            "group_chat_id": "",
            **{kind: True for kind in kinds.KINDS},
            "daily_summary_time": "09:00",
        }

        assert client.put(SETTINGS_URL, {**body, "backups": False}, format="json").status_code == 200
        body.pop("backups")
        response = client.put(SETTINGS_URL, body, format="json")

        assert response.status_code == 200 and response.data["backups"] is False
        assert PlatformAlertSettings.objects.get(admin=linked_admin).backups is False


def encoded(data) -> str:
    return base64.b64encode(json.dumps(data, ensure_ascii=False).encode()).decode()


class TestCommand:
    def test_records_a_report_from_the_workflow(self, linked_admin, queued):
        out = io.StringIO()

        call_command("record_backup_result", encoded(failed_payload("disk full")), stdout=out)

        assert json.loads(out.getvalue()) == {"kind": "backup", "status": "failed", "sent": ["failed"]}
        assert "disk full" in texts(queued)[0]

    @pytest.mark.parametrize(
        "payload",
        [
            "not base64!",
            base64.b64encode(b"\xff\xfe").decode(),
            encoded([1, 2]),
            encoded({**ok_payload(), "name": "secret.txt"}),
            "A" * 9000,
        ],
    )
    def test_anything_else_is_refused(self, payload):
        with pytest.raises(CommandError):
            call_command("record_backup_result", payload, stdout=io.StringIO())

        assert not PlatformAlertState.objects.filter(key=backups.LAST_KEY).exists()

    @pytest.mark.skipif(not (OPS / "backup_report.py").exists(), reason="ops/ is not in this checkout")
    def test_reports_made_by_the_workflow_helper_are_accepted(self, linked_admin, queued, tmp_path):
        result = tmp_path / "backup.json"
        result.write_text(
            "Writers stopped\n"
            + json.dumps(
                {
                    "archive": f"/srv/ilbi-backups/{ARCHIVE}",
                    **{key: value for key, value in ok_payload().items() if key not in ("version", "status", "offsite", "run_url")},
                }
            )
            + "\n",
            encoding="utf-8",
        )
        drill = tmp_path / "drill.json"
        drill.write_text(json.dumps({key: value for key, value in DRILL_OK.items() if key not in ("version", "kind", "status")}), encoding="utf-8")
        helper = [sys.executable, str(OPS / "backup_report.py")]

        backup = subprocess.run(  # noqa: S603 -- the repository's own helper, fixed arguments
            [*helper, "payload", "--status", "ok", "--offsite", "missing", "--result", str(result), "--run-url", RUN_URL],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        restore = subprocess.run(  # noqa: S603 -- the repository's own helper, fixed arguments
            [*helper, "drill-payload", "--status", "ok", "--result", str(drill), "--run-url", RUN_URL],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        call_command("record_backup_result", backup, stdout=io.StringIO())
        call_command("record_backup_result", restore, stdout=io.StringIO())

        last = PlatformAlertState.objects.get(key=backups.LAST_KEY).value
        assert (last["status"], last["offsite"], last["name"], last["run_url"]) == ("ok", "missing", ARCHIVE, RUN_URL)
        assert PlatformAlertState.objects.get(key=backups.DRILL_KEY).value["tables"] == 120
        assert "Tiklash sinovi o‘tdi" in texts(queued)[0]
