"""A version change must align application metadata without changing dependencies."""

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "desktop"))
from release_version import bump, check, phone_bump, phone_check  # noqa: E402


class ReleaseVersionTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        for name in ("desktop/ilbi/package.json", "desktop/ilbi/package-lock.json", "frontend/ilbi/package.json",
                     "frontend/ilbi/package-lock.json", "backend/pyproject.toml", "backend/uv.lock", "desktop/ilbi/preload.cjs", "README.md",
                     "mobile-app/package.json", "mobile-app/package-lock.json", "mobile-app/app.json"):
            target = self.root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, target)
        self.version = check()
        notes = self.root / "docs/releases" / f"v{self.version}.md"
        notes.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / "docs/releases" / notes.name, notes)

    def test_current_metadata_is_consistent(self):
        self.assertEqual(check(self.root), self.version)

    def test_bump_preserves_locked_dependencies_and_requires_new_notes(self):
        path = self.root / "frontend/ilbi/package-lock.json"
        before = json.loads(path.read_text())["packages"].copy()
        before.pop("")
        bump("9.4.1", self.root)
        with self.assertRaisesRegex(ValueError, "release notes"):
            check(self.root)
        (self.root / "docs/releases/v9.4.1.md").write_text("# ILBI v9.4.1\n\nReviewed notes.\n")
        self.assertEqual(check(self.root), "9.4.1")
        after = json.loads(path.read_text())["packages"].copy()
        after.pop("")
        self.assertEqual(before, after)

    def test_platform_bump_leaves_the_phone_app_alone(self):
        path = self.root / "mobile-app/app.json"
        before = path.read_bytes()
        bump("9.4.1", self.root)
        self.assertEqual(path.read_bytes(), before)
        (self.root / "docs/releases/v9.4.1.md").write_text("# ILBI v9.4.1\n\nReviewed notes.\n")
        self.assertEqual(check(self.root), "9.4.1")

    def test_phone_bump_moves_the_phone_app_and_raises_its_build_numbers(self):
        path = self.root / "mobile-app/app.json"
        before = json.loads(path.read_text())["expo"]
        phone_bump("9.5.0", self.root)
        after = json.loads(path.read_text())["expo"]
        self.assertEqual(after["version"], "9.5.0")
        self.assertEqual(after["android"]["versionCode"], before["android"]["versionCode"] + 1)
        self.assertEqual(int(after["ios"]["buildNumber"]), int(before["ios"]["buildNumber"]) + 1)
        self.assertEqual(json.loads((self.root / "mobile-app/package.json").read_text())["version"], "9.5.0")
        self.assertEqual(phone_check(self.root), "9.5.0")
        self.assertEqual(check(self.root), self.version)
        phone_bump("9.5.0", self.root)
        self.assertEqual(json.loads(path.read_text())["expo"]["android"]["versionCode"], after["android"]["versionCode"])

    def test_a_phone_app_out_of_step_with_itself_blocks_release(self):
        path = self.root / "mobile-app/app.json"
        config = json.loads(path.read_text())
        config["expo"]["version"] = "0.0.1"
        path.write_text(json.dumps(config))
        with self.assertRaisesRegex(ValueError, "Phone app versions differ"):
            check(self.root)

    def test_stale_desktop_bridge_blocks_release(self):
        path = self.root / "desktop/ilbi/preload.cjs"
        path.write_text(path.read_text().replace(f"version: '{self.version}'", "version: '0.0.1'"))
        with self.assertRaisesRegex(ValueError, "versions differ"):
            check(self.root)

    def test_invalid_version_does_not_modify_files(self):
        path = self.root / "desktop/ilbi/package.json"
        before = path.read_bytes()
        with self.assertRaises(ValueError):
            bump("v1.3.0;bad", self.root)
        self.assertEqual(path.read_bytes(), before)
