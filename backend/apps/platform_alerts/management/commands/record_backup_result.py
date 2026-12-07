"""Store one nightly backup or monthly restore-drill result and tell the administrators.

    python manage.py record_backup_result <base64 JSON from ops/backup_report.py>

``.github/workflows/data-backup.yml`` runs it on the server over SSH. The
report holds the archive name, size, checksum, times, disk space and a short
error line; anything else is refused (see ``backups.parse_report``). Prints
one JSON line: the kind, the status and the messages that went out.
"""

import base64
import binascii
import json

from django.core.management.base import BaseCommand, CommandError

from apps.platform_alerts import backups

MAX_PAYLOAD = 8192


class Command(BaseCommand):
    help = "Store a backup or restore-drill result from the nightly workflow and alert the administrators."

    def add_arguments(self, parser):
        parser.add_argument("payload", help="base64-encoded JSON report made by ops/backup_report.py")

    def handle(self, *args, payload, **options):
        if len(payload) > MAX_PAYLOAD:
            raise CommandError("Hisobot juda katta.")
        try:
            data = json.loads(base64.b64decode(payload, validate=True).decode("utf-8"))
        except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
            raise CommandError("Hisobotni o‘qib bo‘lmadi: base64 ko‘rinishidagi JSON kutilgan.") from exc
        try:
            report = backups.parse_report(data)
        except backups.BackupReportError as exc:
            raise CommandError(str(exc)) from exc
        sent = backups.record(report)
        self.stdout.write(json.dumps({"kind": report["kind"], "status": report["status"], "sent": sent}))
