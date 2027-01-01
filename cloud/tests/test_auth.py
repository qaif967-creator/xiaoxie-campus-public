"""T-002 云端认证集成测试：设备激活、邀请码核销、令牌哈希存储（R-08、R-21）。"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from cloud.auth import ACTIVATE_RATE_LIMITER, INVITE_INVALID_MESSAGE
from cloud.config import load_settings
from cloud.db import connect, init_db
from cloud.main import create_app
from cloud.quota import reset_turn_dedup
from cloud.security import code_hint_of, sha256_hex

VALID_CODE = "ABCD-EFGH-JKLM"


class AuthActivateTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory(prefix="campus_t002_auth_")
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)
        reset_turn_dedup()
        ACTIVATE_RATE_LIMITER._hits.clear()

    def _make_client(self, invite_required: bool) -> TestClient:
        env = {
            "CAMPUS_ADMIN_TOKEN": "x" * 40,
            "CLOUD_DB_PATH": str(self.tmp_dir / f"auth_{int(invite_required)}.db"),
            "QUOTA_DAILY_DEFAULT": "20",
        }
        if invite_required:
            env["CAMPUS_REQUIRE_INVITE_CODE"] = "1"
        settings = load_settings(env)
        init_db(settings.cloud_db_path, settings=settings)
        client = TestClient(create_app(settings))
        client.settings = settings  # type: ignore[attr-defined]
        return client

    def _insert_invite(self, conn, code: str, max_uses: int = 1) -> str:
        invite_id = "inv-" + code.replace("-", "").lower()
        conn.execute(
            "INSERT INTO cloud_invites "
            "(invite_id, code_sha256, code_hint, max_uses, used_count, expires_at, revoked_at, note) "
            "VALUES (?, ?, ?, ?, 0, ?, NULL, '测试邀请')",
            (invite_id, sha256_hex(code), code_hint_of(code), max_uses, "2099-01-01T00:00:00+00:00"),
        )
        conn.commit()
        return invite_id

    def test_trial_auto_activate(self):
        """内测不带邀请码自动激活签发令牌且 invite_id 为 NULL"""
        client = self._make_client(invite_required=False)
        resp = client.post(
            "/api/v1/auth/activate",
            json={"device_name": "小廖的手机", "platform": "android"},
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()
        for key in (
            "account_id", "device_id", "device_token", "token_type",
            "token_expires_at", "auth_state", "quota_daily",
            "quota_used_today", "quota_reset_at", "kb_version",
        ):
            self.assertIn(key, data)
        self.assertEqual(data["token_type"], "Bearer")
        self.assertEqual(data["auth_state"], "active")
        self.assertEqual(data["quota_daily"], 20)
        self.assertEqual(data["quota_used_today"], 0)

        conn = connect(client.settings.cloud_db_path)
        try:
            acc = conn.execute(
                "SELECT invite_id, auth_state, quota_daily FROM cloud_accounts "
                "WHERE account_id = ?",
                (data["account_id"],),
            ).fetchone()
            self.assertIsNotNone(acc)
            self.assertIsNone(acc["invite_id"])
            self.assertEqual(acc["auth_state"], "active")
            self.assertEqual(acc["quota_daily"], 20)
            dev = conn.execute(
                "SELECT platform, status FROM cloud_devices WHERE device_id = ?",
                (data["device_id"],),
            ).fetchone()
            self.assertEqual(dev["platform"], "android")
            self.assertEqual(dev["status"], "active")
        finally:
            conn.close()

        # Bearer 令牌可用：status 返回配额与 kb_version
        r = client.get(
            "/api/v1/auth/status",
            headers={"Authorization": f"Bearer {data['device_token']}"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["account_id"], data["account_id"])
        self.assertEqual(r.json()["auth_state"], "active")
        self.assertEqual(r.json()["quota_used_today"], 0)
        # 无令牌 → 401 unauthorized
        r401 = client.get("/api/v1/auth/status")
        self.assertEqual(r401.status_code, 401)
        self.assertEqual(r401.json()["error"]["code"], "unauthorized")

    def test_official_invite_redeem_and_invalid(self):
        """正式模式有效邀请码核销与无效码 401 invite_invalid"""
        client = self._make_client(invite_required=True)
        conn = connect(client.settings.cloud_db_path)
        try:
            invite_id = self._insert_invite(conn, VALID_CODE, max_uses=1)
        finally:
            conn.close()

        # 无效码（库中不存在）→ 统一 401 文案，防枚举
        bad = client.post(
            "/api/v1/auth/activate",
            json={"invite_code": "ZZZZ-ZZZZ-ZZZZ", "device_name": "手机A", "platform": "ios"},
        )
        self.assertEqual(bad.status_code, 401)
        self.assertEqual(bad.json()["error"]["code"], "invite_invalid")
        self.assertEqual(bad.json()["error"]["message"], INVITE_INVALID_MESSAGE)

        # 有效码 → 激活成功并核销
        ok = client.post(
            "/api/v1/auth/activate",
            json={"invite_code": VALID_CODE, "device_name": "手机B", "platform": "android"},
        )
        self.assertEqual(ok.status_code, 200, ok.text)
        conn = connect(client.settings.cloud_db_path)
        try:
            acc = conn.execute(
                "SELECT invite_id FROM cloud_accounts WHERE account_id = ?",
                (ok.json()["account_id"],),
            ).fetchone()
            self.assertEqual(acc["invite_id"], invite_id)
            inv = conn.execute(
                "SELECT used_count, max_uses FROM cloud_invites WHERE invite_id = ?",
                (invite_id,),
            ).fetchone()
            self.assertEqual(inv["used_count"], 1)
        finally:
            conn.close()

        # 同一码 max_uses=1 已核销 → 再次使用同样 401 统一文案
        again = client.post(
            "/api/v1/auth/activate",
            json={"invite_code": VALID_CODE, "device_name": "手机C", "platform": "web_pwa"},
        )
        self.assertEqual(again.status_code, 401)
        self.assertEqual(again.json()["error"]["message"], INVITE_INVALID_MESSAGE)

    def test_token_hash_and_hint_only(self):
        """云端只存令牌 SHA-256 哈希与 key_hint"""
        client = self._make_client(invite_required=False)
        resp = client.post(
            "/api/v1/auth/activate",
            json={"device_name": "小米", "platform": "android"},
        )
        self.assertEqual(resp.status_code, 200)
        token = resp.json()["device_token"]
        conn = connect(client.settings.cloud_db_path)
        try:
            dev = conn.execute(
                "SELECT token_sha256, key_hint FROM cloud_devices WHERE device_id = ?",
                (resp.json()["device_id"],),
            ).fetchone()
            self.assertEqual(dev["token_sha256"], sha256_hex(token))
            self.assertEqual(dev["key_hint"], token[-4:])
            # 原文令牌绝不出现在任何存储列
            stored = " | ".join(
                str(row[0])
                for row in conn.execute("SELECT token_sha256 FROM cloud_devices").fetchall()
            )
            self.assertNotIn(token, stored)
            self.assertNotEqual(dev["token_sha256"], token)
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
