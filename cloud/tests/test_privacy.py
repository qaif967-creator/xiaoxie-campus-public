"""T-003 云端二次 PII 脱敏、凭证键名一票否决与日志隐私测试（R-13 / AC-13 / R-22）。"""
from __future__ import annotations

import json
import logging
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from cloud import model_gateway
from cloud import quota as quota_mod
from cloud.auth import make_turn_token
from cloud.config import load_settings
from cloud.db import init_db
from cloud.main import create_app
from cloud.quota import usage_date_str

from cloud.tests.test_chat_sse import (
    ADMIN_TOKEN,
    MODEL_BASE_URL,
    _GatewayMixin,
    _text_chunks,
    _tool_result_item,
    _upstream_sse,
)


class PrivacyTests(_GatewayMixin, unittest.TestCase):
    def setUp(self):
        quota_mod.reset_turn_dedup()
        model_gateway.BREAKER.reset()
        model_gateway.CHAT_RATE_LIMITER = model_gateway.RateLimiter()
        self.captured_requests = []
        tmp = tempfile.TemporaryDirectory(prefix="campus_t003_pii_")
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)
        self.settings = load_settings({
            "CAMPUS_ADMIN_TOKEN": ADMIN_TOKEN,
            "CLOUD_DB_PATH": str(self.tmp_dir / "cloud.db"),
            "CAMPUS_MODEL_BASE_URL": MODEL_BASE_URL,
            "CAMPUS_MODEL_API_KEY": "test-dummy-key",
            "CAMPUS_MODEL_NAME": "qwen-plus",
            "CAMPUS_MODEL_FALLBACK_NAME": "qwen-turbo",
            "CAMPUS_TEST_ALLOW_INSECURE_MODEL": "1",
        })
        init_db(self.settings.cloud_db_path, settings=self.settings)
        self.client = TestClient(create_app(self.settings))
        r = self.client.post(
            "/api/v1/auth/activate",
            json={"device_name": "隐私测试机", "platform": "android"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.device_token = r.json()["device_token"]
        self.account_id = r.json()["account_id"]

    def ctx_with(self, **extra) -> dict:
        base = {
            "app_version": "1.0.0",
            "platform": "android",
            "public_kb_version": 0,
            "student_summary": None,
            "now_iso": "2026-12-28T10:00:00",
            "is_offline_cache": False,
        }
        base.update(extra)
        return base

    def test_pii_second_layer_and_forbidden_keys(self):
        """云端二次 PII 脱敏与凭证键名一票否决"""
        # 独立捕获列表：mixin 的 mock_upstream 已往 self.captured_requests 记 url/auth/body，
        # 这里只收上游请求体本身，避免同一调用被双重计数。
        captured = []

        def handler(request):
            captured.append(json.loads(request.content.decode("utf-8")))
            return _upstream_sse(_text_chunks(["好的。"]))

        self.mock_upstream(handler)

        # ① 出站正文二次脱敏：证件号/手机号/邮箱/≥12 位长数字被占位符替换，10 位课程代码保留
        content = (
            "我的身份证 12345678901234567X，手机 13812345678，"
            "邮箱 stu@example.com，编号 12345678901234，课程 0113510001。"
        )
        tr = _tool_result_item()
        tr["data"] = {**tr["data"], "contact": "13999999999"}
        events = self.stream_events(self.body(
            turn_id="turn-pii-1",
            messages=[{"role": "user", "content": content}],
            tool_results=[tr],
            turn_token=make_turn_token(
                ADMIN_TOKEN, self.account_id, "turn-pii-1", usage_date_str()
            ),
        ))
        self.assertEqual(self.types(events)[-1], "done")
        up_msgs = captured[-1]["messages"]
        user_text = [m["content"] for m in up_msgs if m.get("role") == "user"][-1]
        self.assertIn("[证件号]", user_text)
        self.assertIn("[手机号]", user_text)
        self.assertIn("[邮箱]", user_text)
        self.assertIn("[长编号]", user_text)
        self.assertIn("0113510001", user_text)
        for raw in ("12345678901234567X", "13812345678", "stu@example.com", "12345678901234"):
            self.assertNotIn(raw, user_text)
        tool_content = [m["content"] for m in up_msgs if m.get("role") == "tool"][-1]
        self.assertIn("[手机号]", tool_content)
        self.assertNotIn("13999999999", tool_content)

        used_before = self.quota_used()

        # ② client_context 夹带 password 键名 → 400 forbidden_key
        r1 = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(turn_id="turn-key-1", client_context=self.ctx_with(password="secret")),
            headers=self.headers(),
        )
        self.assertEqual(r1.status_code, 400)
        self.assertEqual(r1.json()["error"]["details"]["reason"], "forbidden_key")

        # ③ tool_results.data 夹带 CASTGC 键（大小写不敏感）→ 400 forbidden_key
        tr2 = _tool_result_item(tool_call_id="tc2")
        tr2["data"] = {"CASTGC": "ST-123456-ticket", "ok_note": "x"}
        r2 = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(turn_id="turn-key-2", tool_results=[tr2]),
            headers=self.headers(),
        )
        self.assertEqual(r2.status_code, 400)
        self.assertEqual(r2.json()["error"]["details"]["reason"], "forbidden_key")

        # ④ 原始 CASTGC= / Bearer 头模式 → 400 credential_detected
        r3 = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(
                turn_id="turn-key-3",
                messages=[{"role": "user", "content": "帮我带上 CASTGC=ST-9-abc 去查询"}],
            ),
            headers=self.headers(),
        )
        self.assertEqual(r3.status_code, 400)
        self.assertEqual(r3.json()["error"]["details"]["reason"], "credential_detected")

        r4 = self.client.post(
            "/api/v1/agent/chat",
            json=self.body(
                turn_id="turn-key-4",
                messages=[{"role": "user", "content": "Authorization: Bearer abcdef12345678"}],
            ),
            headers=self.headers(),
        )
        self.assertEqual(r4.status_code, 400)
        self.assertEqual(r4.json()["error"]["details"]["reason"], "credential_detected")

        # 四次拒绝均未到达上游、未扣配额
        self.assertEqual(len(captured), 1)
        self.assertEqual(self.quota_used(), used_before)

    def test_logs_contain_no_content_or_auth_header(self):
        """日志不含对话正文与 Authorization 头"""
        records = []

        class Capture(logging.Handler):
            def emit(self, record):
                records.append(record.getMessage())

        access_logger = logging.getLogger("campus.cloud.access")
        capture_handler = Capture()
        access_logger.addHandler(capture_handler)
        self.addCleanup(access_logger.removeHandler, capture_handler)

        self.mock_upstream(lambda request: _upstream_sse(_text_chunks(["日志测试回答。"])))
        events = self.stream_events(self.body(
            turn_id="turn-log-1",
            messages=[{"role": "user", "content": "绝密正文标记XYZ123 查课表"}],
        ))
        self.assertEqual(self.types(events)[-1], "done")
        joined = "\n".join(records)
        self.assertTrue(records, "访问日志应至少有一条记录")
        self.assertNotIn("绝密正文标记XYZ123", joined)
        self.assertNotIn(self.device_token, joined)
        self.assertNotIn("Authorization", joined)
        self.assertNotIn("Bearer", joined)


if __name__ == "__main__":
    unittest.main()
