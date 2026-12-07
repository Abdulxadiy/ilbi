"""Nightly backup, retention, off-server report and restore drill, without a server or database.

The shell and Python tools run for real; ``ops/compose.sh``, ``docker`` and
``scripts/data_backup.py`` are replaced by small fakes that log what they were
asked to do.
"""

import base64
import fcntl
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REAL_PYTHON = sys.executable


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "ops" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(ROOT / "ops"))
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(ROOT / "ops"))
    return module


retention = load("backup_retention")
report = load("backup_report")


def name_at(moment, suffix="0123456789ab"):
    return f"ilbi-data-{moment.strftime('%Y%m%dT%H%M%SZ')}-{suffix}.tar.gpg"


def write_executable(path, text):
    path.write_text(text)
    path.chmod(0o700)


class RetentionTests(unittest.TestCase):
    now = datetime(2026, 12, 7, 0, 0, tzinfo=timezone.utc)

    def test_keeps_two_days_in_full_then_one_per_day_week_and_month(self):
        names = []
        # Two archives a day (a pre-deploy one at noon, the nightly one) for 400 days.
        for days in range(400):
            day = self.now - timedelta(days=days)
            names += [name_at(day - timedelta(hours=1)), name_at(day - timedelta(hours=12), "ba9876543210")]
        keep, remove = retention.plan(names, now=self.now)
        self.assertEqual(len(keep) + len(remove), len(names))
        recent = [name for name in names if retention.archive_time(name) >= self.now - timedelta(hours=48)]
        self.assertTrue(set(recent) <= set(keep))
        newest_per_day = {}
        for name in names:
            moment = retention.archive_time(name)
            newest_per_day[moment.date()] = max(newest_per_day.get(moment.date(), name), name)
        days = sorted(newest_per_day, reverse=True)[:7]
        self.assertTrue({newest_per_day[day] for day in days} <= set(keep))
        months = {(retention.archive_time(name).year, retention.archive_time(name).month) for name in keep}
        self.assertEqual(len(months), 6)
        self.assertLessEqual(len(keep), len(recent) + 7 + 5 + 6)
        self.assertEqual(keep[0], max(names))

    def test_a_gap_does_not_throw_old_backups_away(self):
        # Backups stopped 90 days ago: 2026-08-30 ... 2026-09-08, one a day.
        old = [name_at(self.now - timedelta(days=90 + day)) for day in range(10)]
        keep, remove = retention.plan(old, now=self.now)
        self.assertEqual(keep[0], max(old))
        # The 7 newest days stay, plus the newest of week 35 (30 Aug) and of August (31 Aug).
        self.assertEqual(len(keep), 9)
        self.assertEqual(remove, [name_at(self.now - timedelta(days=97))])  # 1 September

    def test_other_names_are_never_chosen(self):
        names = ["notes.txt", "ilbi-data-20261201T000000Z-XYZ.tar.gpg", ".ilbi-data-1.partial", name_at(self.now)]
        keep, remove = retention.plan(names, now=self.now)
        self.assertEqual(keep, [name_at(self.now)])
        self.assertEqual(remove, [])

    def test_folder_command_removes_only_unkept_archives(self):
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            now = datetime.now(timezone.utc)
            archives = [name_at(now - timedelta(days=day)) for day in range(30)]
            for name in archives:
                (folder / name).write_bytes(b"x")
            (folder / "README").write_text("keep me")
            os.symlink(folder / archives[-1], folder / name_at(now - timedelta(days=500), "aaaaaaaaaaaa"))
            made = {"archive": str(folder / archives[0]), "sha256": "a" * 64, "files": 3, "created_at": "2026-12-07T00:00:00Z"}
            result = subprocess.run(
                [REAL_PYTHON, str(ROOT / "ops/backup_retention.py"), "dir", str(folder), "--apply", "--backup-result", json.dumps(made)],
                capture_output=True, text=True, timeout=30, check=True,
            )
            data = json.loads(result.stdout)
            left = sorted(path.name for path in folder.iterdir())
            self.assertIn("README", left)
            self.assertIn(archives[0], left)
            self.assertEqual(data["name"], archives[0])
            self.assertEqual(data["bytes"], 1)
            self.assertGreater(data["disk_total"], 0)
            self.assertEqual(data["removed"], 30 - data["kept"])
            self.assertTrue((folder / name_at(now - timedelta(days=500), "aaaaaaaaaaaa")).is_symlink())

    def test_backup_result_must_be_in_the_folder(self):
        with tempfile.TemporaryDirectory() as folder:
            made = {"archive": "/etc/passwd", "sha256": "a" * 64, "created_at": "x"}
            result = subprocess.run(
                [REAL_PYTHON, str(ROOT / "ops/backup_retention.py"), "dir", folder, "--backup-result", json.dumps(made)],
                capture_output=True, text=True, timeout=30, check=False,
            )
            self.assertNotEqual(result.returncode, 0)

    def test_names_command_reads_a_bucket_listing(self):
        now = datetime.now(timezone.utc)
        listing = "\n".join(name_at(now - timedelta(days=day)) for day in range(60)) + "\nother.bin\n"
        result = subprocess.run(
            [REAL_PYTHON, str(ROOT / "ops/backup_retention.py"), "names"],
            input=listing, capture_output=True, text=True, timeout=30, check=True,
        )
        removed = result.stdout.split()
        self.assertNotIn("other.bin", removed)
        self.assertNotIn(name_at(now), removed)
        _, expected = retention.plan(listing.split(), now=now)
        self.assertEqual(removed, expected)
        self.assertGreater(len(removed), 30)


class NightlyBackupTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix="ilbi-nightly-")
        root = self.root = Path(self.folder.name)
        (root / "ops").mkdir()
        (root / "bin").mkdir()
        (root / "backups").mkdir()
        for name in ("backup.sh", "nightly_backup.sh", "backup_retention.py"):
            shutil.copy2(ROOT / "ops" / name, root / "ops" / name)
        write_executable(
            root / "ops/compose.sh",
            '#!/usr/bin/env bash\nprintf "compose %s\\n" "$*" >> "$TEST_COMMAND_LOG"\n'
            'if [[ "$1" == ps ]]; then printf "ilbi\\ncelery_worker\\ncelery_beat\\nbot\\npostgres\\n"; fi\n',
        )
        # python3 on PATH: fake data_backup.py, the real interpreter for everything else.
        write_executable(
            root / "bin/python3",
            '#!/usr/bin/env bash\n'
            'if [[ "$1" == scripts/data_backup.py ]]; then\n'
            '  printf "backup %s\\n" "$2" >> "$TEST_COMMAND_LOG"\n'
            '  if [[ -n "${FAKE_BACKUP_FAIL:-}" ]]; then echo "Zaxira olinmadi." >&2; exit 18; fi\n'
            '  name="ilbi-data-$(date -u +%Y%m%dT%H%M%SZ)-0123456789ab.tar.gpg"\n'
            '  printf "secret-bytes" > "$FAKE_BACKUPS/$name"\n'
            '  printf "{\\"archive\\": \\"%s\\", \\"sha256\\": \\"%s\\", \\"files\\": 4, \\"created_at\\": \\"2026-12-07T00:00:00+00:00\\"}\\n" "$FAKE_BACKUPS/$name" "$(printf %064d 0)"\n'
            '  exit 0\n'
            'fi\n'
            f'exec "{REAL_PYTHON}" "$@"\n',
        )
        now = datetime.now(timezone.utc)
        for day in range(1, 40):
            (root / "backups" / name_at(now - timedelta(days=day))).write_bytes(b"old")
        self.log = root / "commands"

    def tearDown(self):
        self.folder.cleanup()

    def run_nightly(self, **extra):
        env = {
            **os.environ,
            "PATH": f"{self.root}/bin:{os.environ['PATH']}",
            "TEST_COMMAND_LOG": str(self.log),
            "FAKE_BACKUPS": str(self.root / "backups"),
            "ILBI_BACKUP_DIR": str(self.root / "backups"),
            **extra,
        }
        return subprocess.run(
            ["bash", str(self.root / "ops/nightly_backup.sh")],
            env=env, capture_output=True, text=True, timeout=60, check=False,
        )

    def test_backup_pauses_writers_thins_old_archives_and_prints_the_result(self):
        result = self.run_nightly()
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout.strip().splitlines()[-1])
        commands = self.log.read_text().splitlines()
        self.assertEqual(commands[1], "compose stop ilbi celery_worker celery_beat bot")
        self.assertEqual(commands[2], "backup create")
        self.assertTrue(commands[3].startswith("compose start --wait"))
        self.assertTrue((self.root / "backups" / data["name"]).exists())
        self.assertEqual(data["bytes"], len("secret-bytes"))
        self.assertGreater(data["removed"], 0)
        left = [path for path in (self.root / "backups").iterdir()]
        self.assertEqual(len(left), data["kept"])
        # The workflow helper accepts it and builds the report the server stores.
        result_file = self.root / "backup.json"
        result_file.write_text(result.stdout)
        outputs = subprocess.run(
            [REAL_PYTHON, str(ROOT / "ops/backup_report.py"), "outputs", str(result_file)],
            capture_output=True, text=True, timeout=30, check=True,
        ).stdout
        self.assertIn(f"name={data['name']}", outputs)

    def test_a_failed_backup_fails_and_restarts_the_writers(self):
        result = self.run_nightly(FAKE_BACKUP_FAIL="1")
        self.assertEqual(result.returncode, 18)
        self.assertIn("Zaxira olinmadi.", result.stderr)
        commands = self.log.read_text().splitlines()
        self.assertTrue(commands[-1].startswith("compose start --wait"))
        self.assertEqual(len(list((self.root / "backups").iterdir())), 39)  # nothing thinned on failure

    def test_a_busy_server_exits_75(self):
        with open(self.root / ".operations.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            result = self.run_nightly(ILBI_BACKUP_LOCK_WAIT="1")
        self.assertEqual(result.returncode, 75)
        self.assertFalse(self.log.exists())


class ReportTests(unittest.TestCase):
    def decode(self, text):
        return json.loads(base64.b64decode(text.strip()))

    def run_report(self, *args):
        return subprocess.run(
            [REAL_PYTHON, str(ROOT / "ops/backup_report.py"), *args],
            capture_output=True, text=True, timeout=30, check=False,
        )

    def result_file(self, folder, **changes):
        data = {
            "archive": "/srv/ilbi-backups/ilbi-data-20261207T223700Z-0123456789ab.tar.gpg",
            "name": "ilbi-data-20261207T223700Z-0123456789ab.tar.gpg",
            "bytes": 1234, "sha256": "b" * 64, "files": 5, "created_at": "2026-12-07T22:37:00+00:00",
            "disk_free": 10, "disk_total": 20, "kept": 9, "removed": 2, **changes,
        }
        path = Path(folder) / "backup.json"
        path.write_text("compose noise\n" + json.dumps(data) + "\n")
        return path

    def test_ok_report_carries_archive_facts_only(self):
        with tempfile.TemporaryDirectory() as folder:
            path = self.result_file(folder)
            result = self.run_report("payload", "--status", "ok", "--offsite", "missing", "--result", str(path), "--run-url", "https://github.com/x/y/actions/runs/1")
            self.assertEqual(result.returncode, 0, result.stderr)
            data = self.decode(result.stdout)
            self.assertEqual(data["status"], "ok")
            self.assertEqual(data["offsite"], "missing")
            self.assertEqual(data["bytes"], 1234)
            self.assertNotIn("archive", data)
            self.assertEqual(data["run_url"], "https://github.com/x/y/actions/runs/1")

    def test_failed_report_keeps_one_clean_error_line(self):
        with tempfile.TemporaryDirectory() as folder:
            errors = Path(folder) / "backup.err"
            errors.write_text("noise\n::warning::x\nZaxira olinmadi:\x1b[31m disk to‘ldi\n\n")
            data = self.decode(self.run_report("payload", "--status", "failed", "--offsite", "skipped", "--error-file", str(errors)).stdout)
            self.assertEqual(data["detail"], "Zaxira olinmadi: [31m disk to‘ldi")

    def test_unreadable_ok_result_becomes_a_failure(self):
        with tempfile.TemporaryDirectory() as folder:
            path = self.result_file(folder, archive="/srv/ilbi-backups/../etc/x.tar.gpg")
            data = self.decode(self.run_report("payload", "--status", "ok", "--offsite", "ok", "--result", str(path)).stdout)
            self.assertEqual(data["status"], "failed")
            self.assertEqual(data["offsite"], "skipped")

    def test_outputs_refuse_an_odd_path(self):
        with tempfile.TemporaryDirectory() as folder:
            path = self.result_file(folder, archive="/srv/ilbi backups/ilbi-data-20261207T223700Z-0123456789ab.tar.gpg")
            self.assertNotEqual(self.run_report("outputs", str(path)).returncode, 0)

    def test_drill_report(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "drill.json"
            path.write_text(json.dumps({
                "archive": "ilbi-data-20261207T223700Z-0123456789ab.tar.gpg", "tables": 98,
                "rows": {"tenants": 4, "accounts": 12, "products": None, "sales": 300}, "seconds": 41,
                "created_at": "2026-12-07T22:37:00+00:00", "app_version": "1.16.0",
            }))
            data = self.decode(self.run_report("drill-payload", "--status", "ok", "--result", str(path)).stdout)
            self.assertEqual((data["kind"], data["status"], data["tables"], data["rows"]["sales"]), ("drill", "ok", 98, 300))


class RestoreDrillTests(unittest.TestCase):
    token = "0123456789abcdef0123456789abcdef"
    container = "ilbi-data-restore-0123456789abcdef"

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix="ilbi-drill-")
        root = self.root = Path(self.folder.name)
        for part in ("bin", "backups", "work"):
            (root / part).mkdir()
        now = datetime.now(timezone.utc)
        (root / "backups" / name_at(now - timedelta(days=1))).write_bytes(b"older")
        (root / "backups" / name_at(now)).write_bytes(b"newest")
        (root / "pass").write_text("x" * 32)
        self.log = root / "commands"
        report = json.dumps({
            "container": self.container, "volume": self.container, "resource_token": self.token,
            "source_created_at": "2026-12-07T22:37:00+00:00", "app_version": "1.16.0",
        })
        write_executable(
            root / "bin/python3",
            '#!/usr/bin/env bash\n'
            'printf "python %s %s %s\\n" "$(basename "$1")" "$2" "$(basename "$4")" >> "$TEST_COMMAND_LOG"\n'
            'mkdir -p "$6/media" "$6/docs"\n'
            f"printf '%s\\n' '{report}'\n",
        )
        write_executable(
            root / "bin/docker",
            '#!/usr/bin/env bash\n'
            'printf "docker %s\\n" "$*" >> "$TEST_COMMAND_LOG"\n'
            'case "$1 $2" in\n'
            '  "exec "*)\n'
            '    sql="${@: -1}"\n'
            '    case "$sql" in\n'
            '      *pg_tables*) for i in $(seq 1 "${FAKE_TABLES:-40}"); do echo "t$i"; done;'
            ' printf "django_migrations\\ntenants_tenant\\naccounts_user\\nsales_sale\\n" ;;\n'
            '      *django_migrations*) echo 250 ;;\n'
            '      *accounts_user*) echo 7 ;;\n'
            '      *) echo 3 ;;\n'
            '    esac ;;\n'
            f'  "container inspect"|"volume inspect") printf \'[{{"Labels": {{"io.ilbi.data-restore": "%s"}}, "Config": {{"Labels": {{"io.ilbi.data-restore": "%s"}}}}}}]\' "${{FAKE_TOKEN:-{self.token}}}" "${{FAKE_TOKEN:-{self.token}}}" ;;\n'
            '  *) ;;\n'
            'esac\n',
        )

    def tearDown(self):
        self.folder.cleanup()

    def run_drill(self, **extra):
        env = {**os.environ, "PATH": f"{self.root}/bin:{os.environ['PATH']}", "TEST_COMMAND_LOG": str(self.log), **extra}
        return subprocess.run(
            [REAL_PYTHON, str(ROOT / "ops/restore_drill.py"), "--backups", str(self.root / "backups"),
             "--work", str(self.root / "work"), "--passphrase-file", str(self.root / "pass")],
            env=env, capture_output=True, text=True, timeout=60, check=False,
        )

    def test_restores_the_newest_counts_rows_and_cleans_up(self):
        result = self.run_drill()
        self.assertEqual(result.returncode, 0, result.stderr)
        data = json.loads(result.stdout)
        self.assertEqual(data["archive"], max(path.name for path in (self.root / "backups").iterdir()))
        self.assertEqual(data["tables"], 44)
        self.assertEqual(data["rows"], {"tenants": 3, "accounts": 7, "products": None, "sales": 3})
        commands = self.log.read_text().splitlines()
        self.assertIn(f"python data_backup.py restore {data['archive']}", commands)
        self.assertIn(f"docker rm --force {self.container}", commands)
        self.assertIn(f"docker volume rm {self.container}", commands)
        self.assertEqual(list((self.root / "work").iterdir()), [])

    def test_a_nearly_empty_restore_fails_but_still_cleans_up(self):
        result = self.run_drill(FAKE_TABLES="3")
        self.assertEqual(result.returncode, 1)
        self.assertIn("juda kam jadval", result.stderr)
        commands = self.log.read_text().splitlines()
        self.assertIn(f"docker rm --force {self.container}", commands)
        self.assertEqual(list((self.root / "work").iterdir()), [])

    def test_never_removes_a_resource_with_another_label(self):
        result = self.run_drill(FAKE_TOKEN="f" * 32)
        self.assertEqual(result.returncode, 1)
        self.assertIn("belgisi mos emas", result.stderr)
        self.assertNotIn(f"docker rm --force {self.container}", self.log.read_text())


try:
    import yaml
except ImportError:  # pragma: no cover - PyYAML is on GitHub's Ubuntu runners and in the backend environment
    yaml = None


@unittest.skipIf(yaml is None, "PyYAML is not installed")
class WorkflowTests(unittest.TestCase):
    def setUp(self):

        self.workflow = yaml.safe_load((ROOT / ".github/workflows/data-backup.yml").read_text())
        self.deploy = yaml.safe_load((ROOT / ".github/workflows/deploy.yml").read_text())
        self.text = (ROOT / ".github/workflows/data-backup.yml").read_text()

    def test_schedule_and_gate(self):
        triggers = self.workflow[True]  # YAML 1.1 reads the key "on" as True
        self.assertEqual([entry["cron"] for entry in triggers["schedule"]], ["37 22 * * *", "17 23 1 * *"])
        self.assertIn("workflow_dispatch", triggers)
        for job in self.workflow["jobs"].values():
            self.assertIn("vars.DEPLOY_ENABLED == 'true'", job["if"])
            self.assertEqual(job["environment"], {"name": "production", "deployment": False})

    def test_never_shares_the_deploy_queue(self):
        # A pending run in a shared concurrency group cancels the older pending one: a backup must never cancel a deploy.
        self.assertNotEqual(self.workflow["concurrency"]["group"], self.deploy["concurrency"]["group"])
        self.assertFalse(self.workflow["concurrency"]["cancel-in-progress"])
        self.assertEqual(self.workflow["permissions"], {"contents": "read"})

    def test_secrets_reach_scripts_only_through_env(self):
        for job in self.workflow["jobs"].values():
            for step in job["steps"]:
                self.assertNotIn("secrets.", step.get("run", ""), step.get("name"))

    def test_every_run_block_is_valid_bash(self):
        import re

        for job in self.workflow["jobs"].values():
            for step in job["steps"]:
                if "run" not in step:
                    continue
                # GitHub fills in ${{ ... }} before bash reads the script.
                script = re.sub(r"\$\{\{[^}]*\}\}", "X", step["run"])
                result = subprocess.run(["bash", "-n"], input=script, capture_output=True, text=True, timeout=10, check=False)
                self.assertEqual(result.returncode, 0, f"{step.get('name')}: {result.stderr}")

    def test_server_scripts_exist(self):
        for script in ("ops/nightly_backup.sh", "ops/restore_drill.py", "ops/backup_report.py", "ops/backup_retention.py"):
            self.assertIn(script.split("/")[-1], self.text)
            self.assertTrue((ROOT / script).is_file(), script)
            self.assertTrue(os.access(ROOT / script, os.X_OK), script)


if __name__ == "__main__":
    unittest.main()
