"""A fresh clone gets working local .env files without anyone typing a secret (audit ENV-01)."""
import contextlib
import importlib.util
import io
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("create_local_env", ROOT / "scripts/create_local_env.py")
local_env = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(local_env)

TARGETS = [target for _, target in local_env.FILES]
PLACEHOLDERS = ("change_me", "example-internal", "replace-with", "minio_secret_change")


class LocalEnvTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for example, _ in local_env.FILES:
            (self.root / example).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / example, self.root / example)

    def values(self, target):
        return local_env.read_values(self.root / target)

    def test_creates_all_three_files_with_fresh_matching_secrets(self):
        created, kept, bot_token_missing = local_env.create(self.root)

        self.assertEqual((created, kept, bot_token_missing), (TARGETS, [], True))
        root, backend, bot = (self.values(target) for target in TARGETS)
        self.assertGreaterEqual(len(backend["DJANGO_SECRET_KEY"]), 50)
        self.assertGreaterEqual(len(backend["ILBI_DEMO_PASSWORD"]), 12)
        self.assertEqual(root["POSTGRES_PASSWORD"], root["DB_PASSWORD"])
        self.assertEqual(root["POSTGRES_PASSWORD"], backend["DB_PASSWORD"])
        self.assertEqual(backend["INTERNAL_SERVICE_TOKEN"], bot["INTERNAL_SERVICE_TOKEN"])
        self.assertEqual((backend["DJANGO_DEBUG"], backend["LOCAL_DEMO_LOGIN_ENABLED"]), ("True", "True"))
        for values in (root, backend, bot):
            for key in ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "DB_PASSWORD", "INTERNAL_SERVICE_TOKEN",
                        "MINIO_ROOT_PASSWORD", "ILBI_DEMO_PASSWORD"):
                if key in values:
                    self.assertTrue(values[key], key)
                    self.assertFalse(any(mark in values[key] for mark in PLACEHOLDERS), key)

    def test_dev_minio_has_no_built_in_password_and_stays_on_this_computer(self):
        # A password written in the repository is known to everyone (audit SEC-20).
        compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
        self.assertIn("MINIO_ROOT_PASSWORD: ${MINIO_ROOT_PASSWORD:-}", compose)
        self.assertNotIn("minio_secret_2026", compose)
        for port in ("9000", "9001"):
            self.assertIn(f'"${{MINIO_BIND_ADDRESS:-127.0.0.1}}:{port}:{port}"', compose)

    def test_every_other_line_of_the_example_is_kept(self):
        local_env.create(self.root)

        for example, target in local_env.FILES:
            before = (self.root / example).read_text(encoding="utf-8").splitlines()
            after = (self.root / target).read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(before), len(after))
            changed = {old.split("=", 1)[0] for old, new in zip(before, after) if old != new}
            allowed = set(local_env.FIXED) | {key for keys, _ in local_env.GENERATED for key in keys}
            self.assertLessEqual(changed, allowed, target)

    def test_existing_files_are_never_touched(self):
        local_env.create(self.root)
        before = {target: (self.root / target).read_bytes() for target in TARGETS}

        created, kept, _ = local_env.create(self.root)

        self.assertEqual((created, kept), ([], TARGETS))
        self.assertEqual(before, {target: (self.root / target).read_bytes() for target in TARGETS})

    def test_a_missing_file_is_rebuilt_to_match_the_survivors(self):
        local_env.create(self.root)
        survivors = (self.values(".env"), self.values("telegram_bot_sms/.env"))
        (self.root / "backend/.env").write_text(
            (self.root / "backend/.env").read_text(encoding="utf-8").replace(
                "TELEGRAM_BOT_TOKEN=replace-with-your-telegram-bot-token", "TELEGRAM_BOT_TOKEN=123:synthetic"
            ),
            encoding="utf-8",
        )
        (self.root / "telegram_bot_sms/.env").unlink()

        created, _, bot_token_missing = local_env.create(self.root)

        self.assertEqual(created, ["telegram_bot_sms/.env"])
        self.assertFalse(bot_token_missing)
        bot = self.values("telegram_bot_sms/.env")
        self.assertEqual(bot["INTERNAL_SERVICE_TOKEN"], survivors[1]["INTERNAL_SERVICE_TOKEN"])
        self.assertEqual(bot["TELEGRAM_BOT_TOKEN"], "123:synthetic")
        self.assertEqual(self.values(".env")["DB_PASSWORD"], survivors[0]["DB_PASSWORD"])

    def test_force_regenerates_and_keeps_the_previous_file(self):
        local_env.create(self.root)
        old = (self.root / "backend/.env").read_bytes()

        created, kept, _ = local_env.create(self.root, force=True)

        self.assertEqual((created, kept), (TARGETS, []))
        self.assertEqual((self.root / "backend/.env.previous").read_bytes(), old)
        self.assertNotEqual((self.root / "backend/.env").read_bytes(), old)

    def test_output_names_files_but_never_a_secret(self):
        output = io.StringIO()
        with patch.object(local_env, "ROOT", self.root), contextlib.redirect_stdout(output):
            self.assertEqual(local_env.main([]), 0)

        text = output.getvalue()
        for target in TARGETS:
            self.assertIn(target, text)
        for target in TARGETS:
            for key, value in self.values(target).items():
                if key in {name for keys, _ in local_env.GENERATED for name in keys}:
                    self.assertNotIn(value, text, key)

    def test_missing_example_stops_before_writing_anything(self):
        (self.root / "backend/.env.example").unlink()

        with self.assertRaises(SystemExit):
            local_env.create(self.root)
        self.assertFalse(any((self.root / target).exists() for target in TARGETS))


if __name__ == "__main__":
    unittest.main()
