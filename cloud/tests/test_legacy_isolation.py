"""T-008 旧版 MVP 测试隔离执行器契约测试（R-15 / AC-15）。

三个用例共享一次完整执行器运行（setUpClass）：
隔离执行 → 27 项旧接口检查 → data/campus.db 字节级恢复 → stdout 单行 JSON 契约。
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
EXECUTOR = REPO_ROOT / "tools" / "run_legacy_tests_isolated.py"


class TestLegacyIsolation(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        proc = subprocess.run(
            [sys.executable, str(EXECUTOR)],
            cwd=str(REPO_ROOT), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=420,
        )
        cls.exit_code = proc.returncode
        cls.stdout_text = proc.stdout
        json_lines = [ln for ln in proc.stdout.splitlines() if ln.strip().startswith("{")]
        cls.payload: dict = json.loads(json_lines[-1]) if json_lines else {}
        cls.db_path = REPO_ROOT / "data" / "campus.db"
        cls.sha_on_disk_now = (
            hashlib.sha256(cls.db_path.read_bytes()).hexdigest()
            if cls.db_path.is_file() else ""
        )

    def test_隔离执行_27项旧接口检查且退出码0(self):
        """隔离执行 27 项旧接口检查且退出码 0"""
        self.assertEqual(self.exit_code, 0, f"执行器退出码非 0，stdout 尾部：{self.stdout_text[-600:]}")
        self.assertTrue(self.payload.get("ok") is True)
        self.assertEqual(self.payload.get("exit_code_child"), 0)
        self.assertGreaterEqual(self.payload.get("checks_passed", 0), 27)
        self.assertGreaterEqual(self.payload.get("checks_total", 0), 27)

    def test_运行前后_data_campus_db_SHA256完全一致(self):
        """运行前后 data/campus.db SHA-256 完全一致"""
        self.assertTrue(self.payload.get("db_restored") is True)
        before = self.payload.get("sha256_before", "")
        after = self.payload.get("sha256_after", "")
        self.assertTrue(before and after)
        self.assertEqual(before, after)
        # 恢复动作发生在执行器进程内；执行器退出后磁盘上的库必须仍是原始字节
        self.assertEqual(self.sha_on_disk_now, before)

    def test_单行_stdout_JSON契约字段齐全(self):
        """单行 stdout JSON 契约字段齐全"""
        expected_keys = {
            "ok", "exit_code_child", "checks_passed", "checks_total",
            "sha256_before", "sha256_after", "db_restored",
            "summary", "output_tail",
        }
        self.assertEqual(set(self.payload.keys()), expected_keys)
        self.assertIsInstance(self.payload["ok"], bool)
        self.assertIsInstance(self.payload["db_restored"], bool)
        self.assertIsInstance(self.payload["exit_code_child"], int)
        self.assertLessEqual(len(self.payload["output_tail"]), 2000)
        self.assertTrue(self.payload["summary"].strip())
        for key in ("sha256_before", "sha256_after"):
            self.assertRegex(self.payload[key], r"^[0-9a-f]{64}$")


if __name__ == "__main__":
    unittest.main()
