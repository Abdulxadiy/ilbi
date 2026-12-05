"""Production images are built from named release lines, and from the lock file only.

Reads the Dockerfiles, the production Compose file and the CI workflow; nothing is built.

Run: python -m unittest discover -s tests/deployment -p 'test_image_versions.py' -v
(audit OPS-09)
"""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOCKERFILES = ("frontend/ilbi/Dockerfile", "backend/Dockerfile", "telegram_bot_sms/Dockerfile")
# Chainguard publishes only `latest` without a subscription; MinIO is an optional profile.
FLOATING_BY_NECESSITY = {"cgr.dev/chainguard/minio:latest"}


def images(text):
    found = re.findall(r"^\s*FROM\s+(\S+)", text, flags=re.M | re.I)
    found += re.findall(r"--from=(\S+)", text)
    found += re.findall(r"^\s*image:\s*['\"]?([^'\"\s$]+)['\"]?\s*$", text, flags=re.M)
    # Stage names (FROM application AS production) are not images.
    stages = set(re.findall(r"\sAS\s+(\S+)", text, flags=re.I))
    return [image for image in found if image not in stages]


class ImageVersionTests(unittest.TestCase):
    def test_every_production_image_names_a_release_line(self):
        checked = 0
        for name in (*DOCKERFILES, "docker-compose.prod.yml"):
            for image in images((ROOT / name).read_text(encoding="utf-8")):
                if image in FLOATING_BY_NECESSITY:
                    continue
                with self.subTest(file=name, image=image):
                    self.assertIn(":", image, "an image without a tag means `latest`")
                    tag = image.rsplit(":", 1)[1]
                    self.assertNotEqual(tag, "latest")
                    self.assertRegex(tag, r"^\d+(\.\d+)*(-[a-z0-9.]+)?$", "the tag must start with a version")
                    checked += 1
        self.assertGreaterEqual(checked, 7)

    def test_the_edge_is_tested_on_the_image_it_ships_with(self):
        base = re.search(r"^FROM (nginx:\S+) AS production$", (ROOT / "frontend/ilbi/Dockerfile").read_text(encoding="utf-8"), flags=re.M)
        self.assertIsNotNone(base)
        self.assertIn(f"docker pull {base.group(1)}\n", (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8"))
        self.assertIn(f'"{base.group(1)}"', (ROOT / "tests/deployment/test_https_edge.py").read_text(encoding="utf-8"))

    def test_both_python_images_use_the_same_installer_line(self):
        lines = {
            name: re.search(r"--from=(ghcr\.io/astral-sh/uv:\S+)", (ROOT / name).read_text(encoding="utf-8")).group(1)
            for name in ("backend/Dockerfile", "telegram_bot_sms/Dockerfile")
        }
        self.assertEqual(len(set(lines.values())), 1, lines)

    def test_dependencies_come_from_the_lock_file_only(self):
        for name in ("backend/Dockerfile", "telegram_bot_sms/Dockerfile"):
            text = (ROOT / name).read_text(encoding="utf-8")
            syncs = re.findall(r"^RUN (.*uv sync.*)$", text, flags=re.M)
            self.assertTrue(syncs, name)
            for command in syncs:
                with self.subTest(file=name, command=command):
                    self.assertNotIn("||", command, "no fallback that resolves versions again")
                    for part in command.split("&&"):
                        if "uv sync" in part:
                            self.assertIn("--frozen", part)


if __name__ == "__main__":
    unittest.main()
