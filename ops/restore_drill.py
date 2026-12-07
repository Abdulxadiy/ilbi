#!/usr/bin/env python3
"""Monthly restore drill: prove the newest backup can really be restored.

Started on the server by .github/workflows/data-backup.yml, inside the
``.operations.lock`` shared with backups and deployments. It restores the
newest archive with ``scripts/data_backup.py restore`` into a new PostgreSQL
container that has no network, counts what came back, then removes the
container, its volume and the restored files. It never touches the live
database or the live files: data_backup.py only restores into a fresh
container and a folder that did not exist.

Prints one JSON line; exit code 0 when the drill passed, 1 when it did not.
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from backup_retention import archive_time, folder_archives  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
LABEL = "io.ilbi.data-restore"
RESTORE_USER = "ilbi_restore"
NAME = re.compile(r"^ilbi-data-restore-[0-9a-f]{16}$")
TOKEN = re.compile(r"^[0-9a-f]{32}$")
# Rows counted after the restore: a backup that restores but is empty must not pass.
KEY_TABLES = {
    "tenants": "tenants_tenant",
    "accounts": "accounts_user",
    "products": "catalog_product",
    "sales": "sales_sale",
}
MIN_TABLES = 20
FREE_SPACE_FACTOR = 4


class DrillError(Exception):
    pass


def run(argv, *, timeout=120, stdin=None):
    try:
        return subprocess.run(  # noqa: S603 -- fixed argv, no shell
            argv, capture_output=True, text=True, timeout=timeout, check=False, stdin=stdin
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DrillError(f"{argv[0]} ishlamadi yoki kutish muddati tugadi.") from exc


def newest_archive(folder):
    names = sorted(folder_archives(folder), key=archive_time)
    if not names:
        raise DrillError("Serverda tiklash uchun zaxira arxivi yo‘q.")
    return Path(folder) / names[-1]


def query(container, sql):
    result = run(
        ["docker", "exec", container, "psql", "-U", RESTORE_USER, "-d", RESTORE_USER, "-tA", "-c", sql],
        timeout=300,
    )
    if result.returncode:
        raise DrillError("Tiklangan bazadan so‘rov bajarilmadi.")
    return result.stdout.strip()


def labels_of(kind, name):
    result = run(["docker", kind, "inspect", name])
    if result.returncode:
        return None
    record = json.loads(result.stdout)[0]
    return record.get("Labels") if kind == "volume" else record.get("Config", {}).get("Labels")


def remove_resources(report):
    """Remove only the container and volume this drill's restore created (label token must match)."""
    name, token = report.get("container", ""), report.get("resource_token", "")
    if not NAME.match(name) or not TOKEN.match(token):
        raise DrillError("Tiklash natijasidagi resurs nomi kutilganidek emas; hech narsa o‘chirilmadi.")
    for kind, removal in (("container", ["docker", "rm", "--force", name]), ("volume", ["docker", "volume", "rm", name])):
        labels = labels_of(kind, name)
        if labels is None:
            continue
        if (labels or {}).get(LABEL) != token:
            raise DrillError("Tiklash resursi belgisi mos emas; o‘chirish bajarilmadi.")
        if run(removal).returncode:
            raise DrillError(f"Sinov {kind} o‘chirilmadi: {name}")


def drill(args):
    started = time.monotonic()
    folder = Path(args.backups)
    archive = newest_archive(folder)
    work = Path(args.work)
    work.mkdir(mode=0o700, parents=True, exist_ok=True)
    needed = archive.stat().st_size * FREE_SPACE_FACTOR + 1024**3
    if shutil.disk_usage(work).free < needed:
        raise DrillError("Diskda tiklash sinovi uchun joy yetmaydi.")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination = work / f"drill-{stamp}"
    restored = run(
        [
            "python3",
            str(ROOT / "scripts/data_backup.py"),
            "restore",
            "--archive",
            str(archive),
            "--destination",
            str(destination),
            "--passphrase-file",
            args.passphrase_file,
        ],
        timeout=3600,
    )
    if restored.returncode:
        message = (restored.stderr.strip().splitlines() or ["Tiklash bajarilmadi."])[-1]
        raise DrillError(message[:300])
    report = json.loads(restored.stdout.strip().splitlines()[-1])
    try:
        container = report["container"]
        tables = {line for line in query(container, "select tablename from pg_tables where schemaname = 'public'").splitlines() if line}
        if len(tables) < MIN_TABLES:
            raise DrillError(f"Tiklangan bazada juda kam jadval bor ({len(tables)}).")
        if "django_migrations" not in tables or int(query(container, "select count(*) from django_migrations")) < 1:
            raise DrillError("Tiklangan bazada migratsiyalar ro‘yxati yo‘q.")
        rows = {}
        for label, table in KEY_TABLES.items():
            rows[label] = int(query(container, f"select count(*) from {table}")) if table in tables else None
        if not rows.get("accounts"):
            raise DrillError("Tiklangan bazada birorta ham hisob yo‘q.")
        for part in ("media", "docs"):
            if not (destination / part).is_dir():
                raise DrillError(f"Tiklangan {part} papkasi yo‘q.")
        return {
            "archive": archive.name,
            "created_at": report.get("source_created_at"),
            "app_version": report.get("app_version"),
            "tables": len(tables),
            "rows": rows,
            "seconds": int(time.monotonic() - started),
        }
    finally:
        try:
            remove_resources(report)
        finally:
            shutil.rmtree(destination, ignore_errors=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--backups", default="/srv/ilbi-backups")
    # Inside the backup folder: the backup user owns it (700) and the archive scan ignores sub-folders.
    parser.add_argument("--work", default="/srv/ilbi-backups/.restore-drill")
    parser.add_argument("--passphrase-file", dest="passphrase_file", default="/etc/ilbi-backup/passphrase")
    args = parser.parse_args(argv)
    try:
        result = drill(args)
    except (DrillError, OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(str(exc)[:300] or "Tiklash sinovi bajarilmadi.", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
