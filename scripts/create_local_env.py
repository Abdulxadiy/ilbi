#!/usr/bin/env python3
"""Create the ignored local .env files from their tracked examples.

A fresh clone has none of them, so nothing starts. This fills every secret
the development stack needs with a new random value, keeps values that must
match across files identical, and never prints or overwrites a secret:

    python scripts/create_local_env.py

Existing files are left untouched (and their values are reused for the files
that are still missing). Pass --force to regenerate; the old file is kept
next to the new one as ``<name>.previous``. Production files are never
written by this script.
"""
import argparse
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = (
    (".env.example", ".env"),
    ("backend/.env.example", "backend/.env"),
    ("telegram_bot_sms/.env.example", "telegram_bot_sms/.env"),
)
# One generated value per group; every key in a group gets the same value in
# every file, because the services compare them with each other.
GENERATED = (
    (("DJANGO_SECRET_KEY",), lambda: secrets.token_urlsafe(64)),
    (("POSTGRES_PASSWORD", "DB_PASSWORD"), lambda: secrets.token_urlsafe(24)),
    (("INTERNAL_SERVICE_TOKEN",), lambda: secrets.token_urlsafe(48)),
    (("MINIO_ROOT_PASSWORD",), lambda: secrets.token_urlsafe(24)),
    (("ILBI_DEMO_PASSWORD",), lambda: secrets.token_urlsafe(15)),
)
# Local development only: debug on, demo accounts sign in without Telegram,
# e-mails are printed to the backend log instead of being sent.
FIXED = {
    "DJANGO_DEBUG": "True",
    "LOCAL_DEMO_LOGIN_ENABLED": "True",
    "EMAIL_BACKEND": "django.core.mail.backends.console.EmailBackend",
}
BOT_TOKEN = "TELEGRAM_BOT_TOKEN"


def read_values(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.lstrip().startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def render(example: str, values: dict[str, str]) -> str:
    lines = []
    for line in example.splitlines():
        key = line.split("=", 1)[0].strip() if "=" in line and not line.lstrip().startswith("#") else None
        lines.append(f"{key}={values[key]}" if key in values else line)
    return "\n".join(lines) + "\n"


def create(root: Path | None = None, force: bool = False) -> tuple[list[str], list[str], bool]:
    """Write the missing files. Returns (created, kept, bot_token_missing)."""
    root = root or ROOT
    missing = [example for example, _ in FILES if not (root / example).is_file()]
    if missing:
        raise SystemExit("Example files are missing: " + ", ".join(missing))

    # Values already on disk win, so one surviving file keeps the others in step.
    values = dict(FIXED)
    if not force:
        for _, target in FILES:
            if (root / target).is_file():
                existing = read_values(root / target)
                for keys, _ in GENERATED:
                    for key in keys:
                        if existing.get(key):
                            values.update({name: existing[key] for name in keys})
                if existing.get(BOT_TOKEN) and not existing[BOT_TOKEN].startswith("replace-"):
                    values[BOT_TOKEN] = existing[BOT_TOKEN]
    for keys, make in GENERATED:
        if keys[0] not in values:
            value = make()
            values.update({key: value for key in keys})

    created, kept = [], []
    for example, target in FILES:
        path = root / target
        if path.is_file() and not force:
            kept.append(target)
            continue
        if path.is_file():
            path.replace(path.with_name(path.name + ".previous"))
        path.write_text(render((root / example).read_text(encoding="utf-8"), values), encoding="utf-8", newline="\n")
        created.append(target)
    return created, kept, BOT_TOKEN not in values


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--force", action="store_true", help="regenerate existing files (old ones kept as *.previous)")
    options = parser.parse_args(argv)
    created, kept, bot_token_missing = create(force=options.force)
    for target in created:
        print(f"yaratildi: {target}")
    for target in kept:
        print(f"bor edi, tegilmadi: {target}")
    if created:
        print("\nKeyingi qadamlar:")
        print("  1. docker compose up --build")
        print("  2. docker compose exec ilbi python manage.py seed_demo_platform "
              "--products-per-tenant 200 --employees-per-tenant 5 --sales-per-tenant 50")
        print("  3. http://localhost:5173 — login: demo_owner yoki demo_admin; "
              "parol backend/.env ichidagi ILBI_DEMO_PASSWORD")
    if bot_token_missing:
        print("\nTelegram kodi bilan kirish uchun @BotFather'da alohida test bot oching va tokenini")
        print(f"backend/.env hamda telegram_bot_sms/.env fayllaridagi {BOT_TOKEN} ga yozing.")
        print("Production botining tokenini bu yerda ishlatmang.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
