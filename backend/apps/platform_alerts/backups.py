"""Backup results from the nightly GitHub workflow, and what the administrators hear about them.

``.github/workflows/data-backup.yml`` runs ``manage.py record_backup_result``
on the server after every nightly backup and every monthly restore drill. The
facts are kept in ``PlatformAlertState``: archive name, size, checksum, times,
disk space and a short error line, never a key, a passphrase or shop data.

Messages ("Zaxira nusxalar"): a backup that failed, an off-server copy that
failed, the recovery after either, and the monthly restore drill. The
five-minute health check covers the remaining case, a workflow that stopped
reporting at all: no report for 26 hours (or none 30 hours after the check
first ran) is a problem.
"""

import datetime
import re
from urllib.parse import urlsplit

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.tg_bot.formatting import escape_html

from . import kinds

LAST_KEY = "backup:last"
LAST_OK_KEY = "backup:last-ok"
DRILL_KEY = "backup:drill"
WATCH_KEY = "backup:watch-since"
STALE_HOURS = 26
FIRST_WAIT_HOURS = 30
DETAIL_LIMIT = 300

STATUSES = ("ok", "failed", "busy")
DRILL_STATUSES = ("ok", "failed")
OFFSITE = ("ok", "missing", "failed", "skipped")
OFFSITE_TEXT = {"ok": "bor", "missing": "sozlanmagan", "failed": "xato", "skipped": "yo‘q"}
ARCHIVE = re.compile(r"^ilbi-data-\d{8}T\d{6}Z-[0-9a-f]{12}\.tar\.gpg$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
RUN_URL = re.compile(r"^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/runs/\d+$")
CONTROL = re.compile(r"[\x00-\x1f\x7f]+")
COUNT_FIELDS = ("bytes", "disk_free", "disk_total", "kept", "removed")


class BackupReportError(ValueError):
    pass


def _count(data, key, *, required=True):
    value = data.get(key)
    if value is None and not required:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise BackupReportError(f"{key} manfiy bo‘lmagan butun son bo‘lishi kerak.")
    return value


def _text(value, limit=DETAIL_LIMIT) -> str:
    return CONTROL.sub(" ", str(value or "")).strip()[:limit]


def _moment(value) -> str:
    try:
        moment = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError as exc:
        raise BackupReportError("Vaqt ISO ko‘rinishida bo‘lishi kerak.") from exc
    if moment.tzinfo is None:
        raise BackupReportError("Vaqt mintaqasi ko‘rsatilmagan.")
    return moment.isoformat()


def _optional_moment(value):
    try:
        return _moment(value) if value else None
    except BackupReportError:
        return None


def parse_report(data) -> dict:
    """Check a report field by field; returns the cleaned copy that is stored."""
    if not isinstance(data, dict) or data.get("version") != 1:
        raise BackupReportError("Hisobot versiyasi 1 bo‘lishi kerak.")
    kind = data.get("kind", "backup")
    report = {"kind": kind, "at": timezone.now().isoformat()}
    url = str(data.get("run_url") or "")
    if RUN_URL.match(url):
        report["run_url"] = url
    if kind == "drill":
        if data.get("status") not in DRILL_STATUSES:
            raise BackupReportError("Tiklash sinovi holati ok yoki failed bo‘lishi kerak.")
        report["status"] = data["status"]
        if report["status"] == "ok":
            if not ARCHIVE.match(str(data.get("archive", ""))):
                raise BackupReportError("Arxiv nomi kutilganidek emas.")
            rows = data.get("rows")
            if not isinstance(rows, dict):
                raise BackupReportError("Qatorlar soni ro‘yxati yo‘q.")
            report.update(
                {
                    "archive": data["archive"],
                    "tables": _count(data, "tables"),
                    "seconds": _count(data, "seconds"),
                    "rows": {_text(key, 20): _count(rows, key, required=False) for key in list(rows)[:10]},
                    "created_at": _optional_moment(data.get("created_at")),
                }
            )
        else:
            report["detail"] = _text(data.get("detail"))
        return report
    if kind != "backup":
        raise BackupReportError("Hisobot turi backup yoki drill bo‘lishi kerak.")
    if data.get("status") not in STATUSES or data.get("offsite") not in OFFSITE:
        raise BackupReportError("Holat yoki tashqi nusxa qiymati noto‘g‘ri.")
    report.update({"status": data["status"], "offsite": data["offsite"]})
    if report["status"] == "ok":
        if not ARCHIVE.match(str(data.get("name", ""))):
            raise BackupReportError("Arxiv nomi kutilganidek emas.")
        if not SHA256.match(str(data.get("sha256", ""))):
            raise BackupReportError("SHA-256 kutilganidek emas.")
        report.update({key: _count(data, key) for key in COUNT_FIELDS})
        report.update({"name": data["name"], "sha256": data["sha256"], "created_at": _moment(data.get("created_at"))})
        if report["offsite"] == "failed":
            report["offsite_detail"] = _text(data.get("offsite_detail"))
    else:
        if report["offsite"] != "skipped":
            raise BackupReportError("Zaxira olinmagan bo‘lsa, tashqi nusxa skipped bo‘ladi.")
        report["detail"] = _text(data.get("detail"))
    return report


# Reading and writing the stored facts


def _state(key) -> dict:
    from .models import PlatformAlertState

    row = PlatformAlertState.objects.filter(key=key).first()
    return dict(row.value or {}) if row else {}


def _when(report, key="at"):
    try:
        return datetime.datetime.fromisoformat(report[key])
    except (KeyError, TypeError, ValueError):
        return None


def size_text(value) -> str:
    if value is None:
        return "—"
    for unit, size in (("GB", 1024**3), ("MB", 1024**2), ("KB", 1024)):
        if value >= size:
            return f"{value / size:.1f} {unit}"
    return f"{value} B"


def _local(moment) -> str:
    return timezone.localtime(moment).strftime("%d.%m.%Y %H:%M") if moment else "—"


def _hours_since(moment, now) -> int:
    return max(0, int((now - moment).total_seconds() // 3600))


def _link(report) -> str:
    url = report.get("run_url")
    return f'\n<a href="{escape_html(url)}">GitHub’dagi jurnal</a>' if url else ""


def _last_ok_line(last_ok, now) -> str:
    moment = _when(last_ok)
    if not moment:
        return "Oxirgi muvaffaqiyatli zaxira: hali yo‘q"
    return f"Oxirgi muvaffaqiyatli zaxira: {_local(moment)} ({_hours_since(moment, now)} soat oldin)"


def _failure_text(report, last_ok, now) -> str:
    if report["status"] == "busy":
        reason = "server 30 daqiqadan ortiq band bo‘ldi (deploy yoki boshqa zaxira); uch marta urinildi"
    else:
        reason = report.get("detail") or "noma’lum, GitHub’dagi jurnalga qarang"
    return (
        "🔴 <b>Zaxira nusxa olinmadi</b>\n"
        f"Sabab: {escape_html(reason)}\n"
        f"{_last_ok_line(last_ok, now)}"
        f"{_link(report)}"
    )


def _offsite_text(report) -> str:
    reason = report.get("offsite_detail") or "noma’lum, GitHub’dagi jurnalga qarang"
    return (
        "🟠 <b>Zaxira serverda olindi, lekin serverdan tashqariga ko‘chirilmadi</b>\n"
        f"Arxiv: {escape_html(report['name'])}, {size_text(report['bytes'])}\n"
        f"Sabab: {escape_html(reason)}\n"
        "Server diski buzilsa, bu nusxa ham u bilan yo‘qoladi."
        f"{_link(report)}"
    )


def _recovered_text(report) -> str:
    return (
        "🟢 <b>Zaxira nusxa tuzaldi</b>\n"
        f"Arxiv: {escape_html(report['name'])}, {size_text(report['bytes'])}\n"
        f"Serverdan tashqari nusxa: {OFFSITE_TEXT[report['offsite']]}"
    )


def _drill_text(report) -> str:
    if report["status"] != "ok":
        return (
            "🔴 <b>Tiklash sinovi o‘tmadi</b>\n"
            f"Sabab: {escape_html(report.get('detail') or 'noma’lum, GitHub’dagi jurnalga qarang')}\n"
            "Zaxira nusxadan tiklab bo‘lishini tekshirish kerak."
            f"{_link(report)}"
        )
    rows = report.get("rows") or {}
    labels = {"tenants": "do‘konlar", "accounts": "hisoblar", "products": "tovarlar", "sales": "cheklar"}
    counted = ", ".join(f"{label}: {rows[key]}" for key, label in labels.items() if rows.get(key) is not None)
    return (
        "✅ <b>Tiklash sinovi o‘tdi</b>\n"
        f"Nusxa: {_local(_when(report, 'created_at'))}, {report['tables']} ta jadval"
        + (f" ({escape_html(counted)})" if counted else "")
        + f"\nAlohida konteynerga {report['seconds']} soniyada tiklandi va o‘chirildi."
    )


def _end_silence() -> bool:
    """A report arrived, so "no report for 26 hours" is over: reset that health check.

    True when the administrators had been told about the silence; the message
    about this report then says it is fixed, and the health check sends no
    second "Tuzaldi" about it.
    """
    from .health import state_key
    from .recipients import alert_cache

    try:
        cache = alert_cache()
        state = cache.get(state_key("backup")) or {}
        cache.delete(state_key("backup"))
    except Exception:
        return False
    return bool(state.get("alerted"))


def record(report) -> list[str]:
    """Store a parsed report and send the messages it calls for; returns what was sent."""
    from .models import PlatformAlertState
    from .services import notify

    now = timezone.now()
    if report["kind"] == "drill":
        PlatformAlertState.objects.update_or_create(key=DRILL_KEY, defaults={"value": report})
        notify(kinds.BACKUPS, _drill_text(report))
        return ["drill-ok" if report["status"] == "ok" else "drill-failed"]
    with transaction.atomic():
        last, _ = PlatformAlertState.objects.select_for_update().get_or_create(key=LAST_KEY, defaults={"value": {}})
        previous = dict(last.value or {})
        last.value = report
        last.save(update_fields=["value", "updated_at"])
        if report["status"] == "ok":
            PlatformAlertState.objects.update_or_create(key=LAST_OK_KEY, defaults={"value": report})
    silent = _end_silence()
    sent = []
    if report["status"] != "ok":
        notify(kinds.BACKUPS, _failure_text(report, _state(LAST_OK_KEY), now))
        sent.append("failed")
    elif report["offsite"] == "failed":
        notify(kinds.BACKUPS, _offsite_text(report))
        sent.append("offsite-failed")
    elif silent or (previous and (previous.get("status") != "ok" or previous.get("offsite") == "failed")):
        notify(kinds.BACKUPS, _recovered_text(report))
        sent.append("recovered")
    return sent


# The health check, the daily summary and the settings page


def _is_production() -> bool:
    url = urlsplit(settings.FRONTEND_URL)
    return url.scheme == "https" and (url.hostname or "") not in {"", "localhost", "127.0.0.1"}


def health_check():
    """Is the nightly backup still reporting? (ok, detail); ok None when it does not apply here."""
    from .models import PlatformAlertState

    if not _is_production():
        return None, ""
    now = timezone.now()
    last = _state(LAST_KEY)
    moment = _when(last)
    if moment is None:
        watch, _ = PlatformAlertState.objects.get_or_create(key=WATCH_KEY, defaults={"value": {"at": now.isoformat()}})
        since = _when(watch.value or {}) or now
        if now - since < datetime.timedelta(hours=FIRST_WAIT_HOURS):
            return None, ""
        return False, f"{FIRST_WAIT_HOURS} soatdan beri birorta natija kelmadi; GitHub’dagi “Production data backup” ishini tekshiring"
    if now - moment > datetime.timedelta(hours=STALE_HOURS):
        return False, f"{_hours_since(moment, now)} soatdan beri yangi nusxa yo‘q (oxirgisi {_local(moment)})"
    if last.get("status") != "ok":
        return None, ""  # the failure itself was already sent when it was reported
    return True, f"oxirgisi {_local(_when(last))}, {size_text(last.get('bytes'))}"


def summary_lines() -> list[str]:
    last, last_ok, drill = _state(LAST_KEY), _state(LAST_OK_KEY), _state(DRILL_KEY)
    lines = []
    if not last:
        lines.append("• Zaxira: hali ma’lumot kelmagan")
    elif last.get("status") == "ok":
        lines.append(
            f"• Zaxira: {_local(_when(last))}, {size_text(last.get('bytes'))}; "
            f"serverdan tashqari nusxa: {OFFSITE_TEXT.get(last.get('offsite'), '—')}"
        )
    else:
        lines.append(
            f"• Zaxira: oxirgi urinish xato ({_local(_when(last))}); "
            f"oxirgi muvaffaqiyatli: {_local(_when(last_ok)) if last_ok else 'yo‘q'}"
        )
    if drill:
        result = "o‘tdi" if drill.get("status") == "ok" else "o‘tmadi"
        lines.append(f"• Tiklash sinovi: {_local(_when(drill))}, {result}")
    return lines


def status_for_api() -> dict:
    """What the settings page shows: the last attempt, the last good backup, the last drill."""

    def pick(report, keys):
        return {key: report.get(key) for key in keys} if report else None

    common = ("status", "at", "run_url")
    return {
        "last": pick(_state(LAST_KEY), (*common, "offsite", "name", "bytes", "detail", "offsite_detail", "kept", "removed", "disk_free", "disk_total")),
        "last_ok": pick(_state(LAST_OK_KEY), ("at", "name", "bytes", "offsite")),
        "drill": pick(_state(DRILL_KEY), (*common, "tables", "rows", "seconds", "detail")),
        "stale_hours": STALE_HOURS,
    }
