"""The lint steps of CI stop new findings; the allowance for old ones can only shrink.

Reads the workflow and the two project files; no linter is run here.

Run: python -m unittest discover -s tests/deployment -p 'test_quality_gates.py' -v
(audit OPS-12)
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# Kinds of findings the backend still has (ruff 0.17). On 2026-12-04 there were 11;
# CODE-01 (2026-12-05) fixed the seven that can hide bugs (F401, F403, F405, F811,
# F841, B904, S110). The rest are layout only. Fixing one means deleting it here and
# in the workflow; nothing may be added.
BACKEND_DEBT = {"E501", "I001", "E702", "E402"}
# Warnings the web code still has (105 on 2026-12-04; 62 after FE-02 on 2026-12-05).
# Like the backend list, this number may only go down.
FRONTEND_WARNINGS = 62


class QualityGateTests(unittest.TestCase):
    def test_the_backend_step_checks_every_selected_rule_but_the_known_debt(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        steps = re.findall(r"^\s*- run: (uv run ruff check .*)$", workflow, flags=re.M)
        self.assertEqual(len(steps), 1, steps)
        step = steps[0]
        # A --select here would replace the project's rule set with a short list again.
        self.assertNotIn("--select", step)
        self.assertNotIn("--exit-zero", step)
        ignored = set(re.search(r"--ignore (\S+)", step).group(1).split(",")) if "--ignore" in step else set()
        self.assertLessEqual(ignored, BACKEND_DEBT, "a rule may leave the list, never join it")
        selected = re.search(r"^\[tool\.ruff\.lint\]\nselect = (\[.*\])$", (ROOT / "backend/pyproject.toml").read_text(encoding="utf-8"), flags=re.M)
        self.assertLessEqual({"E", "F", "I", "B", "S"}, set(json.loads(selected.group(1))))

    def test_the_web_lint_fails_on_a_new_warning(self):
        package = json.loads((ROOT / "frontend/ilbi/package.json").read_text(encoding="utf-8"))
        limit = re.search(r"--max-warnings[ =](\d+)", package["scripts"]["lint"])
        self.assertIsNotNone(limit, "without a limit any number of warnings passes")
        self.assertLessEqual(int(limit.group(1)), FRONTEND_WARNINGS)
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn("- run: npm run lint", workflow)

    def test_the_mobile_lint_allows_no_warning(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text(encoding="utf-8")
        self.assertIn("npx eslint . --max-warnings 0", workflow)


if __name__ == "__main__":
    unittest.main()
