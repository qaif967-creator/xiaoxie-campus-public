"""T-012 黄金基准新鲜度与隐私门禁测试（R-13 / R-24，PRD 05 §7.2.1/§7.2.3）。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PY = sys.executable


def _run(script: str, *args: str):
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    return subprocess.run([PY, str(REPO / "tools" / script), *args], cwd=str(REPO),
                          capture_output=True, text=True, encoding="utf-8", errors="replace",
                          env=env, timeout=180, stdin=subprocess.DEVNULL,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


class GoldenCheckTests(unittest.TestCase):
    def test_golden_10_groups_40_cases_zero_diff(self):
        """黄金基准 10 组 40 例与 Python 现场重算差异为 0"""
        proc = _run("export_analysis_golden.py", "--check")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        lines = [ln for ln in proc.stdout.splitlines() if ln.strip().startswith("{")]
        data = json.loads(lines[-1])
        self.assertTrue(data["identical"])
        self.assertEqual(data["mismatches"], 0)
        self.assertGreaterEqual(data["cases"], 40)
        self.assertEqual(data["groups"], 10)
        self.assertFalse(data["wrote_file"])
        self.assertIn("identical=true", data["summary"])

    def test_fixture_privacy_scan_zero_violations(self):
        """fixture 隐私扫描 0 违规"""
        proc = _run("verify_fixtures_privacy.py")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        lines = [ln for ln in proc.stdout.splitlines() if ln.strip().startswith("{")]
        data = json.loads(lines[-1])
        self.assertTrue(data["ok"])
        self.assertEqual(len(data["violations"]), 0)


if __name__ == "__main__":
    unittest.main()