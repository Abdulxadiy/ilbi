"""Keep application versions aligned; a release always needs reviewed Uzbek notes.

The platform (backend, web, desktop) shares one number. The phone app has its own number since
2026-12-15 (owner: the app and the platform need not match); ``--phone`` moves it.
"""

import argparse
import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.compile(r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z.-]+)?")


def check(root=ROOT):
    root = Path(root)
    desktop = json.loads((root / "desktop/ilbi/package.json").read_text())["version"]
    if not VERSION.fullmatch(desktop):
        raise ValueError("Invalid application version")
    versions = {}
    for directory in ("desktop/ilbi", "frontend/ilbi"):
        versions[directory] = json.loads((root / directory / "package.json").read_text())["version"]
        lock = json.loads((root / directory / "package-lock.json").read_text())
        versions[directory + " lock"] = lock["version"]
        versions[directory + " lock root"] = lock["packages"][""]["version"]
    versions["backend"] = tomllib.loads((root / "backend/pyproject.toml").read_text())["project"]["version"]
    backend_lock = tomllib.loads((root / "backend/uv.lock").read_text())
    versions["backend lock"] = next(item["version"] for item in backend_lock["package"] if item["name"] == "ilbi")
    preload = (root / "desktop/ilbi/preload.cjs").read_text()
    versions["desktop bridge"] = re.search(r"\bversion: '([^']+)'", preload)[1]
    if any(value != desktop for value in versions.values()):
        raise ValueError(f"Application versions differ: {versions}")
    notes = root / "docs/releases" / f"v{desktop}.md"
    if not notes.is_file() or not notes.read_text().startswith(f"# ILBI v{desktop}\n"):
        raise ValueError(f"Write reviewed release notes in {notes.relative_to(root)}")
    phone_check(root)
    return desktop


def phone_check(root=ROOT):
    """The phone app's own version: package.json, its lock and app.json agree."""
    root = Path(root)
    lock = json.loads((root / "mobile-app/package-lock.json").read_text())
    versions = {
        "mobile-app": json.loads((root / "mobile-app/package.json").read_text())["version"],
        "mobile-app lock": lock["version"],
        "mobile-app lock root": lock["packages"][""]["version"],
        "mobile app.json": json.loads((root / "mobile-app/app.json").read_text())["expo"]["version"],
    }
    phone = versions["mobile-app"]
    if not VERSION.fullmatch(phone) or any(value != phone for value in versions.values()):
        raise ValueError(f"Phone app versions differ: {versions}")
    return phone


def phone_bump(version, root=ROOT):
    """Sets the phone app's version; a new version also raises the Android and iOS build numbers."""
    if not VERSION.fullmatch(version):
        raise ValueError("Use a version such as 1.3.1 or 1.4.0-beta.1")
    root = Path(root)
    path = root / "mobile-app/app.json"
    config = json.loads(path.read_text())
    expo = config["expo"]
    if expo["version"] != version:
        # Every new phone build needs a higher build number, or Android refuses the update.
        expo["version"] = version
        expo["android"]["versionCode"] = int(expo["android"]["versionCode"]) + 1
        expo["ios"]["buildNumber"] = str(int(expo["ios"]["buildNumber"]) + 1)
    for name in ("package.json", "package-lock.json"):
        file = root / "mobile-app" / name
        data = json.loads(file.read_text())
        data["version"] = version
        if name == "package-lock.json":
            data["packages"][""]["version"] = version
        file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    path.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n")


def bump(version, root=ROOT):
    if not VERSION.fullmatch(version):
        raise ValueError("Use a version such as 1.3.1 or 1.4.0-beta.1")
    root = Path(root)
    for directory in ("desktop/ilbi", "frontend/ilbi"):
        for name in ("package.json", "package-lock.json"):
            path = root / directory / name
            data = json.loads(path.read_text())
            data["version"] = version
            if name == "package-lock.json":
                data["packages"][""]["version"] = version
            path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    path = root / "backend/pyproject.toml"
    path.write_text(re.sub(r'(?m)^version = "[^"]+"', f'version = "{version}"', path.read_text(), count=1))
    path = root / "backend/uv.lock"
    path.write_text(re.sub(r'(\nname = "ilbi"\nversion = ")[^"]+', lambda match: match[1] + version, path.read_text(), count=1))
    path = root / "desktop/ilbi/preload.cjs"
    path.write_text(re.sub(r"\bversion: '[^']+'", f"version: '{version}'", path.read_text(), count=1))
    path = root / "README.md"
    path.write_text(re.sub(r"Current platform release: \[v[^]]+\]\(docs/releases/v[^)]+\)",
                           f"Current platform release: [v{version}](docs/releases/v{version}.md)", path.read_text(), count=1))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", nargs="?", help="Set the next platform version; omit to validate")
    parser.add_argument("--phone", metavar="VERSION", help="Set the phone app's own version and raise its build numbers")
    args = parser.parse_args()
    if args.phone:
        phone_bump(args.phone)
        print(f"Phone app set to {args.phone}.")
    if args.version:
        bump(args.version)
        print(f"Versions set to {args.version}. Write docs/releases/v{args.version}.md, then run this command without arguments.")
    elif not args.phone:
        print("Verified application version:", check(), "· phone app:", phone_check())
