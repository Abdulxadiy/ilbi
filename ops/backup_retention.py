#!/usr/bin/env python3
"""Which encrypted backups to keep: the last two days in full, then one per day, week and month.

``scripts/data_backup.py`` names every archive ``ilbi-data-YYYYMMDDTHHMMSSZ-<12 hex>.tar.gpg``.
Only names of exactly that form are looked at: any other file in the folder or
bucket is never chosen for removal. The newest archive is always kept, and a
period that has no archive does not use up a place, so backups that stopped for
a while are not all thrown away by the passing of time.

Default policy (UTC):
- every archive of the last 48 hours (pre-deploy backups of the same day stay);
- the newest archive of each of the last 7 days that have one;
- the newest of each of the last 5 ISO weeks;
- the newest of each of the last 6 months.

Commands:
    backup_retention.py dir FOLDER [--apply] [--backup-result JSON]
        Prints one JSON line. With --apply it deletes the archives it does not
        keep. With --backup-result (data_backup.py's JSON) the line also
        carries that archive's name, size and checksum and the free disk space.
    backup_retention.py names < LIST
        Reads archive names, one per line (an off-server bucket listing), and
        prints the ones to delete.
"""

import argparse
import json
import os
import re
import shutil
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

ARCHIVE = re.compile(r"^ilbi-data-(\d{8}T\d{6}Z)-[0-9a-f]{12}\.tar\.gpg$")
DEFAULTS = {"keep_hours": 48, "daily": 7, "weekly": 5, "monthly": 6}


def archive_time(name):
    """The UTC moment in an archive name, or None for any other name."""
    match = ARCHIVE.match(name)
    if not match:
        return None
    try:
        return datetime.strptime(match.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def plan(names, *, now, keep_hours=48, daily=7, weekly=5, monthly=6):
    """Split archive names into (keep, remove), both newest first; other names are left out."""
    dated = sorted(
        ((moment, name) for name in set(names) if (moment := archive_time(name)) is not None),
        reverse=True,
    )
    keep = set()
    if dated:
        keep.add(dated[0][1])
    for moment, name in dated:
        if moment >= now - timedelta(hours=keep_hours):
            keep.add(name)
    buckets = (
        (daily, lambda moment: moment.date()),
        (weekly, lambda moment: moment.isocalendar()[:2]),
        (monthly, lambda moment: (moment.year, moment.month)),
    )
    for limit, bucket_of in buckets:
        seen = []
        for moment, name in dated:  # newest first: the first archive of a bucket is its newest
            bucket = bucket_of(moment)
            if bucket in seen:
                continue
            if len(seen) >= limit:
                break
            seen.append(bucket)
            keep.add(name)
    ordered = [name for _, name in dated]
    return [name for name in ordered if name in keep], [name for name in ordered if name not in keep]


def policy(args):
    return {key: getattr(args, key) for key in DEFAULTS}


def folder_archives(folder):
    """Regular archive files directly in ``folder`` (no links, no sub-folders)."""
    names = []
    for entry in os.scandir(folder):
        if archive_time(entry.name) is not None and entry.is_file(follow_symlinks=False):
            names.append(entry.name)
    return names


def run_folder(args):
    folder = Path(args.folder)
    now = datetime.now(timezone.utc)
    keep, remove = plan(folder_archives(folder), now=now, **policy(args))
    removed = []
    if args.apply:
        for name in remove:
            path = folder / name
            if path.is_symlink() or not path.is_file():
                continue
            path.unlink()
            removed.append(name)
    result = {"kept": len(keep), "to_remove": len(remove), "removed": len(removed), "newest": keep[0] if keep else None}
    if args.backup_result:
        made = json.loads(args.backup_result)
        archive = Path(made["archive"])
        if archive.parent.resolve() != folder.resolve() or archive_time(archive.name) is None:
            raise SystemExit("The backup result does not name an archive in this folder.")
        usage = shutil.disk_usage(folder)
        result.update(
            {
                "archive": str(archive),
                "name": archive.name,
                "bytes": archive.stat().st_size,
                "sha256": made["sha256"],
                "files": made.get("files"),
                "created_at": made["created_at"],
                "disk_free": usage.free,
                "disk_total": usage.total,
            }
        )
    print(json.dumps(result, ensure_ascii=False))
    return 0


def run_names(args):
    names = [line.strip() for line in sys.stdin if line.strip()]
    _, remove = plan(names, now=datetime.now(timezone.utc), **policy(args))
    for name in remove:
        print(name)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--keep-hours", dest="keep_hours", type=int, default=DEFAULTS["keep_hours"])
    parser.add_argument("--daily", type=int, default=DEFAULTS["daily"])
    parser.add_argument("--weekly", type=int, default=DEFAULTS["weekly"])
    parser.add_argument("--monthly", type=int, default=DEFAULTS["monthly"])
    commands = parser.add_subparsers(dest="command", required=True)
    folder = commands.add_parser("dir")
    folder.add_argument("folder")
    folder.add_argument("--apply", action="store_true")
    folder.add_argument("--backup-result", dest="backup_result")
    commands.add_parser("names")
    args = parser.parse_args(argv)
    if min(policy(args).values()) < 1:
        parser.error("every keep value must be at least 1")
    return run_folder(args) if args.command == "dir" else run_names(args)


if __name__ == "__main__":
    raise SystemExit(main())
