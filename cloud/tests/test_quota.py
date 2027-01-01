"""T-002 配额集成测试：每日 20 轮、同 turn_id 续传去重、激活 IP 限流（R-08 / RISK-08、RISK-09）。"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from cloud.auth import ACTIVATE_RATE_LIMITER
from cloud.config import load_settings
from cloud.db import connect, init_db
from cloud.main import create_app
from cloud.protocol import CloudError
from cloud.quota import consume_chat_turn, get_used_today, reset_turn_dedup


class QuotaTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(prefix="campus_t002_quota_")
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)
        reset_turn_dedup()
        ACTIVATE_RATE_LIMITER._hits.clear()

    def _make_settings(self, db_name: str):
        settings = load_settings(
            {
                "CAMPUS_ADMIN_TOKEN": "x" * 40,
                "CLOUD_DB_PATH": str(self.tmp_dir / db_name),
                "QUOTA_DAILY_DEFAULT": "20",
            }
        )
        init_db(settings.cloud_db_path, settings=settings)
        return settings

    def _activated(self, db_name: str):
        settings = self._make_settings(db_name)
        client = TestClient(create_app(settings))
        resp = client.post(
            "/api/v1/auth/activate",
            json={"device_name": "配额测试机", "platform": "android"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        return settings, client, resp.json()

    def test_quota_20_turns_then_429(self):
        """每设备每日 20 轮配额首次达限返回 429 quota_exceeded"""
        settings, client, act = self._activated("quota.db")
        conn = connect(settings.cloud_db_path, settings=settings)
        try:
            used = 0
            for i in range(settings.quota_daily_default):
                used = consume_chat_turn(
                    conn, act["account_id"], settings.quota_daily_default, f"turn-{i}"
                )
            self.assertEqual(used, 20)
            with self.assertRaises(CloudError) as cm:
                consume_chat_turn(
                    conn, act["account_id"], settings.quota_daily_default, "turn-over"
                )
            err = cm.exception
            self.assertEqual(err.status_code, 429)
            self.assertEqual(err.code, "quota_exceeded")
            self.assertIsInstance(err.retry_after_seconds, int)
            self.assertGreater(err.retry_after_seconds, 0)

            # auth/status 应显示配额用满且当日已用 20
            r = client.get(
                "/api/v1/auth/status",
                headers={"Authorization": f"Bearer {act['device_token']}"},
            )
            self.assertEqual(r.status_code, 200, r.text)
            self.assertEqual(r.json()["quota_daily"], 20)
            self.assertEqual(r.json()["quota_used_today"], 20)
            self.assertTrue(r.json()["quota_reset_at"])
        finally:
            conn.close()

    def test_same_turn_id_no_double_charge(self):
        """同 turn_id 工具续传不重复扣配额"""
        settings, client, act = self._activated("dedup.db")
        conn = connect(settings.cloud_db_path, settings=settings)
        try:
            first = consume_chat_turn(conn, act["account_id"], 20, "turn-same")
            again = consume_chat_turn(conn, act["account_id"], 20, "turn-same")
            third = consume_chat_turn(conn, act["account_id"], 20, "turn-same")
            self.assertEqual((first, again, third), (1, 1, 1))
            self.assertEqual(get_used_today(conn, act["account_id"]), 1)
            # 新 turn_id 正常累加
            second_turn = consume_chat_turn(conn, act["account_id"], 20, "turn-next")
            self.assertEqual(second_turn, 2)
        finally:
            conn.close()

    def test_activate_ip_rate_limited(self):
        """激活接口 IP 限流触发 rate_limited"""
        settings = self._make_settings("ratelimit.db")
        client = TestClient(create_app(settings))
        # 预填内测限流窗口（60 次 / 10 分钟，RISK-09）：TestClient 固定 IP=testclient
        for _ in range(60):
            allowed, _retry = ACTIVATE_RATE_LIMITER.hit("activate:testclient", 60, 600)
            self.assertTrue(allowed)
        resp = client.post(
            "/api/v1/auth/activate",
            json={"device_name": "限流测试", "platform": "android"},
        )
        self.assertEqual(resp.status_code, 429)
        body = resp.json()["error"]
        self.assertEqual(body["code"], "rate_limited")
        self.assertIsInstance(body["retry_after_seconds"], int)
        self.assertGreater(body["retry_after_seconds"], 0)
        self.assertIn("Retry-After", resp.headers)


if __name__ == "__main__":
    unittest.main()
