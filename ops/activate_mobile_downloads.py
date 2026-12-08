#!/usr/bin/env python3
"""Activate a verified staged mobile download without replacing desktop releases."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path

HEX64 = re.compile(r"[a-f0-9]{64}")
HEX40 = re.compile(r"[a-f0-9]{40}")


def prune(directory, keep_commit):
    """Remove older APK folders once a new one is live. Only plain commit folders that hold
    nothing but ILBI APK files are touched; anything else under mobile/ is left alone."""
    removed = []
    root = Path(directory) / "mobile"
    if root.is_symlink() or not root.is_dir():
        return removed
    for folder in sorted(root.iterdir()):
        if folder.name == keep_commit or folder.is_symlink() or not folder.is_dir() or not HEX40.fullmatch(folder.name):
            continue
        files = list(folder.iterdir())
        if not files or not all(f.is_file() and not f.is_symlink() and re.fullmatch(r"ILBI-[0-9.]+-android-\d+\.apk(\.idsig)?", f.name) for f in files):
            continue
        shutil.rmtree(folder)
        removed.append(folder.name)
    return removed


def activate(directory, staged_feed, commit, replace_signer_from=None):
    directory, staged_feed = Path(directory), Path(staged_feed)
    staged = json.loads(staged_feed.read_text())
    release = staged.get("mobile", {}).get("android", {})
    if staged.get("schema") != 1 or not re.fullmatch(r"[a-f0-9]{40}", commit) or release.get("sourceCommit") != commit:
        raise ValueError("Mobile release commit does not match")
    version, build = release.get("version", ""), release.get("buildNumber", "")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or not isinstance(build, str) or not build.isdigit() or not 0 < int(build) <= 2100000000:
        raise ValueError("Invalid mobile version/build")
    name = f"ILBI-{version}-android-{build}.apk"
    if release.get("applicationId") != "uz.ilbi.mobile" or release.get("url") != f"/downloads/mobile/{commit}/{name}" or not re.fullmatch(r"[a-f0-9]{64}", release.get("signerSha256", "")):
        raise ValueError("Invalid mobile package identity")
    artifact = directory / "mobile" / commit / name
    if any(path.is_symlink() for path in [artifact, artifact.parent, artifact.parent.parent]):
        raise ValueError("Mobile artifact must be a regular file")
    with artifact.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != release.get("sha256") or artifact.stat().st_size != release.get("bytes"):
        raise ValueError("Mobile artifact integrity check failed; current feed preserved")
    published = directory / "releases.json"
    feed = json.loads(published.read_text()) if published.exists() else {"schema": 1}
    if feed.get("schema") != 1:
        raise ValueError("Existing feed schema is invalid")
    mobile = feed.get("mobile") or {}
    previous = mobile.get("android") or (mobile if mobile.get("url") else {})
    replacing = False
    if previous.get("signerSha256") and previous["signerSha256"] != release["signerSha256"]:
        # A new key is only accepted when the caller names the exact key it replaces
        # (the owner's recorded decision in mobile-app/android-signing-public.json).
        if not replace_signer_from or not HEX64.fullmatch(replace_signer_from) or previous["signerSha256"] != replace_signer_from:
            raise ValueError("The established Android signing identity cannot be replaced")
        replacing = True
    if previous.get("buildNumber") and previous != release:
        old_version = tuple(map(int, previous["version"].split('.')))
        if tuple(map(int, version.split('.'))) < old_version or int(build) <= int(previous["buildNumber"]):
            raise ValueError("Mobile publication must advance the native build without downgrading")
    # Keep a legacy Android alias for older download pages, plus the platform-specific entries.
    feed["mobile"] = {**mobile, **release, "android": release}
    temporary = directory / ".releases-mobile.json.part"
    temporary.write_text(json.dumps(feed, indent=2) + "\n")
    temporary.chmod(0o644)
    temporary.replace(published)
    return {**release, "signerReplaced": replacing}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory")
    parser.add_argument("staged_feed")
    parser.add_argument("commit")
    parser.add_argument("--replace-signer-from", help="SHA-256 of the signing certificate the new one replaces")
    parser.add_argument("--prune", action="store_true", help="Remove older APK folders after activation")
    args = parser.parse_args()
    result = activate(args.directory, args.staged_feed, args.commit, args.replace_signer_from)
    if args.prune:
        result["removed"] = prune(args.directory, args.commit)
    print(json.dumps(result))
