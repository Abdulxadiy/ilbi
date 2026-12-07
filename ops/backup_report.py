#!/usr/bin/env python3
"""Helpers for .github/workflows/data-backup.yml.

    backup_report.py outputs RESULT_FILE
        Reads the JSON line ops/nightly_backup.sh printed, checks it and prints
        ``key=value`` lines for $GITHUB_OUTPUT (archive, name, sha256, bytes).
    backup_report.py payload --status ok|failed|busy --offsite ok|missing|failed|skipped ...
        Prints the report for ``manage.py record_backup_result`` as base64 JSON,
        so it crosses SSH and the remote shell without any quoting.
    backup_report.py drill-payload --status ok|failed --result DRILL_FILE ...
        The same for the monthly restore drill (ops/restore_drill.py).

Only facts about the archive go into the report: its name, size, checksum,
times, disk space and a short error line. Never a key, a passphrase or data.
"""

import argparse
import base64
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from backup_retention import archive_time  # noqa: E402

SAFE_PATH = re.compile(r"^/[A-Za-z0-9._/-]+$")
SHA256 = re.compile(r"^[0-9a-f]{64}$")
STATUSES = ("ok", "failed", "busy")
OFFSITE = ("ok", "missing", "failed", "skipped")
DETAIL_LIMIT = 300
CONTROL = re.compile(r"[\x00-\x1f\x7f]+")


def read_result(path):
    """The last JSON line of the server's output, checked field by field."""
    lines = [line for line in Path(path).read_text(encoding="utf-8").splitlines() if line.startswith("{")]
    if not lines:
        raise ValueError("no result line")
    data = json.loads(lines[-1])
    archive = str(data.get("archive", ""))
    name = str(data.get("name", ""))
    if not SAFE_PATH.match(archive) or ".." in archive.split("/") or Path(archive).name != name:
        raise ValueError("unexpected archive path")
    if archive_time(name) is None:
        raise ValueError("unexpected archive name")
    if not SHA256.match(str(data.get("sha256", ""))):
        raise ValueError("unexpected checksum")
    for key in ("bytes", "disk_free", "disk_total", "kept", "removed"):
        if not isinstance(data.get(key), int) or data[key] < 0:
            raise ValueError(f"unexpected {key}")
    return data


def last_line(path):
    """The last non-empty line of an error file, without control characters, short."""
    try:
        text = Path(path).read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    lines = [CONTROL.sub(" ", line).strip() for line in text.splitlines()]
    lines = [line for line in lines if line and not line.startswith("::")]
    return lines[-1][:DETAIL_LIMIT] if lines else ""


def encode(report):
    return base64.b64encode(json.dumps(report, ensure_ascii=False).encode()).decode()


def read_drill(path):
    """The restore drill's JSON line: archive name, table count, row counts, seconds."""
    lines = [line for line in Path(path).read_text(encoding="utf-8").splitlines() if line.startswith("{")]
    if not lines:
        raise ValueError("no drill result")
    data = json.loads(lines[-1])
    if archive_time(str(data.get("archive", ""))) is None:
        raise ValueError("unexpected archive name")
    rows = data.get("rows")
    if not isinstance(rows, dict) or not all(value is None or (isinstance(value, int) and value >= 0) for value in rows.values()):
        raise ValueError("unexpected row counts")
    for key in ("tables", "seconds"):
        if not isinstance(data.get(key), int) or data[key] < 0:
            raise ValueError(f"unexpected {key}")
    return {
        "archive": data["archive"],
        "tables": data["tables"],
        "rows": {str(key)[:20]: value for key, value in list(rows.items())[:10]},
        "seconds": data["seconds"],
        "created_at": str(data.get("created_at") or "")[:40],
        "app_version": str(data.get("app_version") or "")[:20],
    }


def build_drill_payload(args):
    report = {"version": 1, "kind": "drill", "status": args.status}
    if args.run_url:
        report["run_url"] = args.run_url[:300]
    if args.status == "ok":
        try:
            report.update(read_drill(args.result))
        except (OSError, ValueError):
            report.update({"status": "failed", "detail": "Tiklash sinovi natijasini o‘qib bo‘lmadi."})
    else:
        report["detail"] = last_line(args.error_file) if args.error_file else ""
    return encode(report)


def build_payload(args):
    report = {"version": 1, "status": args.status, "offsite": args.offsite}
    if args.run_url:
        report["run_url"] = args.run_url[:300]
    if args.status == "ok":
        try:
            data = read_result(args.result)
        except (OSError, ValueError):
            report.update({"status": "failed", "offsite": "skipped", "detail": "Server natijasini o‘qib bo‘lmadi."})
            return encode(report)
        report.update(
            {
                key: data[key]
                for key in ("name", "bytes", "sha256", "created_at", "disk_free", "disk_total", "kept", "removed")
            }
        )
        if args.offsite == "failed":
            report["offsite_detail"] = last_line(args.offsite_error_file) if args.offsite_error_file else ""
    else:
        report["detail"] = last_line(args.error_file) if args.error_file else ""
    return encode(report)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    outputs = commands.add_parser("outputs")
    outputs.add_argument("result")
    payload = commands.add_parser("payload")
    payload.add_argument("--status", choices=STATUSES, required=True)
    payload.add_argument("--offsite", choices=OFFSITE, required=True)
    payload.add_argument("--result")
    payload.add_argument("--error-file", dest="error_file")
    payload.add_argument("--offsite-error-file", dest="offsite_error_file")
    payload.add_argument("--run-url", dest="run_url")
    drill = commands.add_parser("drill-payload")
    drill.add_argument("--status", choices=("ok", "failed"), required=True)
    drill.add_argument("--result")
    drill.add_argument("--error-file", dest="error_file")
    drill.add_argument("--run-url", dest="run_url")
    args = parser.parse_args(argv)
    if args.command == "outputs":
        data = read_result(args.result)
        for key in ("archive", "name", "sha256", "bytes"):
            print(f"{key}={data[key]}")
        return 0
    if args.status == "ok" and not args.result:
        parser.error("--result is required when the status is ok")
    print(build_drill_payload(args) if args.command == "drill-payload" else build_payload(args))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
