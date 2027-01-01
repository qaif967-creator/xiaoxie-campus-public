"""T-016 管理员 CLI 契约测试（R-16 / AC-16，PRD 05 §7.2.5）。"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))

from tools.admin_collect_public import credential_veto, precheck_draft, sanitize_public_text  # noqa: E402

CLI = str(REPO / "tools" / "admin_cli.py")
CONTROL = {"status": 200, "body": {"ok": True, "date": "2026-12-28", "totals": {"chat_turns": 3}, "by_account": [], "summary": "用量统计"}}


class _Handler(BaseHTTPRequestHandler):
    def _respond(self):
        body = json.dumps(CONTROL["body"]).encode("utf-8")
        self.send_response(CONTROL["status"])
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self._respond()

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        self.rfile.read(length)
        self._respond()

    def log_message(self, *a):
        pass


def run_cli(args: list[str], env_extra: dict | None = None, clear_token: bool = False):
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    if clear_token:
        env.pop("CAMPUS_ADMIN_TOKEN", None)
        env["CAMPUS_ADMIN_NONINTERACTIVE"] = "1"
    if env_extra:
        env.update(env_extra)
    return subprocess.run([sys.executable, CLI, *args], cwd=str(REPO), capture_output=True,
                          text=True, encoding="utf-8", errors="replace", env=env, timeout=60,
                          stdin=subprocess.DEVNULL,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


class AdminCliTests(unittest.TestCase):
    def test_8_subcommands_stdout_json_and_exit_codes(self):
        """8 子命令 stdout 单行 JSON 与退出码映射正确"""
        help_proc = run_cli(["--help"])
        for name in ["create-invites", "revoke-invite", "list-invites", "publish-kb",
                     "rollback-kb", "publish-adapters", "rollback-adapters", "usage"]:
            self.assertIn(name, help_proc.stdout)

        server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        port = server.server_address[1]
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()
        base = ["--base-url", f"http://127.0.0.1:{port}", "--no-via-ssh"]
        token_env = {"CAMPUS_ADMIN_TOKEN": "x" * 40}
        try:
            CONTROL["status"] = 200
            CONTROL["body"] = {"ok": True, "date": "2026-12-28", "totals": {}, "by_account": [], "summary": "用量统计"}
            p = run_cli([*base, "usage"], token_env)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            lines = [ln for ln in p.stdout.splitlines() if ln.strip()]
            self.assertEqual(len(lines), 1)
            obj = json.loads(lines[0])
            self.assertTrue(obj["ok"])
            self.assertIn("summary", obj)

            CONTROL["status"] = 401
            CONTROL["body"] = {"ok": False, "error": {"code": "unauthorized"}}
            p = run_cli([*base, "usage"], token_env)
            self.assertEqual(p.returncode, 3)
            self.assertEqual(len([ln for ln in p.stdout.splitlines() if ln.strip()]), 1)

            CONTROL["status"] = 400
            p = run_cli([*base, "usage"], token_env)
            self.assertEqual(p.returncode, 1)

            CONTROL["status"] = 200
            p = run_cli([*base, "usage"], clear_token=True)
            self.assertEqual(p.returncode, 3)
            obj = json.loads(p.stdout.strip())
            self.assertFalse(obj["ok"])
        finally:
            server.shutdown()

        p = run_cli(["--no-via-ssh", "create-invites", "--count", "999"], token_env)
        self.assertEqual(p.returncode, 2)
        p = run_cli(["--no-via-ssh", "usage", "--date", "2026/12/28"], token_env)
        self.assertEqual(p.returncode, 2)

    def test_public_draft_sanitization_and_credential_veto(self):
        """公开采集草稿脱敏与凭证一票否决"""
        text = "联系 13812345678，证件 12345678901234567X，课程代码 0113510001。"
        cleaned, n = sanitize_public_text(text)
        self.assertEqual(n, 2)
        self.assertNotIn("13812345678", cleaned)
        self.assertNotIn("12345678901234567X", cleaned)
        self.assertIn("0113510001", cleaned)
        self.assertIn("[联系方式见学校官网]", cleaned)
        self.assertIn("[证件号]", cleaned)

        for bad in ["CASTGC=abc", "JSESSIONID=xyz", "ST-123456-ticket", "sk-abcdefghijklmnop1234"]:
            self.assertTrue(credential_veto(bad), f"应否决 {bad}")
        self.assertIn("real_name_leak", credential_veto("本人廖某某", real_name="廖某某"))
        self.assertIn("real_student_no_leak", credential_veto("学号 2023107023", real_no="2023107023"))
        self.assertEqual(credential_veto("公开制度条款第十二条"), [])

        self.assertTrue(precheck_draft({"documents": [{"text": "CASTGC=secret"}]}))
        self.assertEqual(precheck_draft({"documents": [{"text": "学籍管理规定第十二条"}]}), [])

    def test_admin_token_and_model_key_never_printed(self):
        """管理令牌与模型 Key 从不打印到 stdout/stderr"""
        admin_secret = "ADMIN_SECRET_TOKEN_" + "z" * 30
        model_secret = "sk-MODELKEYSECRET1234567890abcdef"
        env = {"CAMPUS_ADMIN_TOKEN": admin_secret, "CAMPUS_MODEL_API_KEY": model_secret}

        p = run_cli(["--base-url", "http://127.0.0.1:1", "--no-via-ssh", "usage"], env)
        self.assertEqual(p.returncode, 1)
        combined = p.stdout + p.stderr
        self.assertNotIn(admin_secret, combined)
        self.assertNotIn(model_secret, combined)

        server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        port = server.server_address[1]
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()
        CONTROL["status"] = 200
        CONTROL["body"] = {"ok": True, "items": [{"invite_id": "i1", "code": "INV-CODE", "code_hint": "INV****"}], "summary": "ok"}
        try:
            p = run_cli(["--base-url", f"http://127.0.0.1:{port}", "--no-via-ssh", "create-invites"], env)
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            combined = p.stdout + p.stderr
            self.assertNotIn(admin_secret, combined)
            self.assertNotIn(model_secret, combined)
            obj = json.loads(p.stdout.strip())
            self.assertEqual(obj["items"][0]["code"], "INV-CODE")
        finally:
            server.shutdown()


if __name__ == "__main__":
    unittest.main()