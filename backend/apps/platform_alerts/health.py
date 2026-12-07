"""Platform health checks run by Celery every five minutes.

A check answers ok (True), problem (False) or not applicable here (None,
for example the site probe on a developer machine). Messages go out on a
change only: a problem seen twice in a row (ten minutes), then once more when
it clears. If Celery itself stops, these checks stop too; the daily summary
not arriving is the sign of that.
"""

import shutil
import socket
import ssl
import time
from dataclasses import dataclass
from urllib.parse import urlsplit

from django.conf import settings

QUEUE_LIMIT = 200
DISK_MIN_FREE_RATIO = 0.10
DISK_MIN_FREE_BYTES = 2 * 1024**3
SSL_MIN_DAYS = 14
PROBE_PATH = "/api/v1/docs/"

LABELS = {
    "database": "Ma’lumotlar bazasi",
    "cache": "Redis",
    "queue": "Fon vazifalari navbati",
    "site": "Sayt va API",
    "ssl": "SSL sertifikati",
    "disk": "Disk joyi",
    "backup": "Kechki zaxira nusxa",
}


def state_key(name: str) -> str:
    """Cache key of one check's state between runs (fails in a row, alerted, since)."""
    return f"platform-alerts:health:{name}"


@dataclass
class Check:
    name: str
    ok: bool | None
    detail: str = ""
    kind: str = ""  # the message kind that carries it; empty means "Platforma holati"

    @property
    def label(self) -> str:
        return LABELS.get(self.name, self.name)


def gib(value: int) -> str:
    return f"{value / 1024**3:.1f} GB"


def check_database() -> Check:
    from apps.core.readiness import database_ready

    try:
        ok = database_ready()
    except Exception:
        ok = False
    return Check("database", ok, "" if ok else "baza javob bermayapti")


def check_cache() -> Check:
    from apps.core.readiness import redis_ready

    try:
        ok = redis_ready()
    except Exception:
        ok = False
    return Check("cache", ok, "" if ok else "Redis javob bermayapti")


def check_queue() -> Check:
    from redis import Redis

    broker = getattr(settings, "CELERY_BROKER_URL", "")
    if not broker.startswith("redis"):
        return Check("queue", None)
    try:
        with Redis.from_url(broker, socket_connect_timeout=2, socket_timeout=2) as client:
            waiting = int(client.llen("celery"))
    except Exception:
        return Check("queue", False, "navbatni o‘qib bo‘lmadi")
    if waiting > QUEUE_LIMIT:
        return Check("queue", False, f"navbatda {waiting} ta vazifa kutib turibdi (chegara {QUEUE_LIMIT})")
    return Check("queue", True, f"navbatda {waiting} ta vazifa")


def disk_usage():
    return shutil.disk_usage(str(settings.MEDIA_ROOT))


def check_disk() -> Check:
    try:
        usage = disk_usage()
    except OSError:
        return Check("disk", None)
    ratio = usage.free / usage.total if usage.total else 0
    detail = f"{ratio:.0%} bo‘sh ({gib(usage.free)} / {gib(usage.total)})"
    ok = ratio >= DISK_MIN_FREE_RATIO and usage.free >= DISK_MIN_FREE_BYTES
    return Check("disk", ok, detail)


def probe_site(timeout: float = 8.0):
    """GET the public API through the edge with the real host name and TLS check.

    Returns (status, days left on the certificate) or None when the site is
    not served over HTTPS (developer machines). ``PLATFORM_HEALTH_EDGE_HOST``
    lets the Celery container reach the edge on the internal network
    (``frontend``) instead of going out to the public address and back.
    """
    url = urlsplit(settings.FRONTEND_URL)
    host = url.hostname or ""
    if url.scheme != "https" or not host or host in {"localhost", "127.0.0.1"}:
        return None
    edge = getattr(settings, "PLATFORM_HEALTH_EDGE_HOST", "") or host
    context = ssl.create_default_context()
    with socket.create_connection((edge, url.port or 443), timeout=timeout) as raw:
        with context.wrap_socket(raw, server_hostname=host) as tls:
            certificate = tls.getpeercert()
            tls.sendall(
                (
                    f"GET {PROBE_PATH} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: ILBI-health\r\n"
                    "Accept: application/json\r\nConnection: close\r\n\r\n"
                ).encode("ascii")
            )
            status_line = tls.recv(128).split(b"\r\n", 1)[0]
    status = int(status_line.split()[1])
    days_left = int((ssl.cert_time_to_seconds(certificate["notAfter"]) - time.time()) // 86400)
    return status, days_left


def site_checks() -> list[Check]:
    try:
        result = probe_site()
    except ssl.SSLCertVerificationError:
        return [
            Check("site", False, "TLS tekshiruvi o‘tmadi"),
            Check("ssl", False, "sertifikat yaroqsiz yoki muddati tugagan"),
        ]
    except (OSError, ValueError, IndexError):
        return [Check("site", False, "sayt javob bermayapti"), Check("ssl", None)]
    if result is None:
        return [Check("site", None), Check("ssl", None)]
    status, days_left = result
    site = Check("site", 200 <= status < 400, f"javob kodi {status}")
    certificate = Check("ssl", days_left >= SSL_MIN_DAYS, f"{days_left} kun qoldi")
    return [site, certificate]


def check_backup() -> Check:
    """Is the nightly backup workflow still reporting? (see ``backups.health_check``)."""
    from . import backups, kinds

    try:
        ok, detail = backups.health_check()
    except Exception:
        ok, detail = None, ""
    return Check("backup", ok, detail, kind=kinds.BACKUPS)


def run_checks() -> list[Check]:
    return [check_database(), check_cache(), check_queue(), *site_checks(), check_disk(), check_backup()]
