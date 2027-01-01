"""T-004 云端公开知识库集成测试：版本递增与增量 diff、RISK-20 门槛、管理员隔离
（R-10、R-11、R-16，PRD 05 §4.2 / §4.3.3）。"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from cloud.config import load_settings
from cloud.db import connect, init_db
from cloud.main import create_app


def _doc(i, extra=""):
    text = (
        "第一章 总则\n"
        f"第一条 为了规范第{i}项事务{extra}，特制定本办法。\n"
        "第二条 本办法适用于全校学生。\n"
        "第三条 本办法由教务处负责解释。\n"
    )
    return {
        "title": f"测试制度{i:02d}",
        "doc_no": f"西政校〔2026〕{i}号",
        "issuer": "西南政法大学",
        "category": "教学",
        "published": "2026-01-01",
        "source_url": f"https://jwc.swupl.edu.cn/doc{i:02d}.htm",
        "text": text,
    }


def _payload(n=20, extra_map=None):
    extra_map = extra_map or {}
    return {"documents": [_doc(i, extra_map.get(i, "")) for i in range(n)]}


class KbPublishSyncTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="campus_t004_kb_")
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)
        self.admin_token = "x" * 40
        self.settings = load_settings(
            {
                "CAMPUS_ADMIN_TOKEN": self.admin_token,
                "CLOUD_DB_PATH": str(self.tmp_dir / "kb.db"),
                "QUOTA_DAILY_DEFAULT": "20",
            }
        )
        init_db(self.settings.cloud_db_path, settings=self.settings)
        self.client = TestClient(create_app(self.settings))
        self.admin_headers = {"X-Admin-Token": self.admin_token}

    def _publish(self, payload):
        return self.client.post(
            "/api/v1/admin/kb/publish", json=payload, headers=self.admin_headers
        )

    def _device_token(self):
        r = self.client.post(
            "/api/v1/auth/activate",
            json={"device_name": "知识库测试机", "platform": "android"},
        )
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()["device_token"]

    def test_version_increment_and_delta(self):
        """公开库版本号递增与 since_version 增量 diff"""
        token = self._device_token()
        bearer = {"Authorization": f"Bearer {token}"}

        r1 = self._publish(_payload(20))
        self.assertEqual(r1.status_code, 200, r1.text)
        self.assertEqual(r1.json()["version"], 1)
        self.assertIsNone(r1.json()["prev_version"])
        self.assertEqual(r1.json()["doc_count"], 20)

        # 内容不变再发：版本仍单调递增且 unchanged=true
        r2 = self._publish(_payload(20))
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["version"], 2)
        self.assertTrue(r2.json()["unchanged"])

        # 修改 1 篇文档后发布 → 版本 3
        r3 = self._publish(_payload(20, extra_map={5: "（2026年修订）"}))
        self.assertEqual(r3.json()["version"], 3)
        self.assertFalse(r3.json()["unchanged"])

        m = self.client.get("/api/v1/kb/manifest", headers=bearer).json()
        self.assertEqual(m["version"], 3)
        self.assertEqual(m["doc_count"], 20)

        # since_version=2 → 增量：只含被修改那篇文档及其全部切片
        d = self.client.get(
            "/api/v1/kb/sync", params={"since_version": 2}, headers=bearer
        ).json()
        self.assertFalse(d["is_full"])
        self.assertEqual(d["version"], 3)
        self.assertEqual(len(d["documents"]), 1)
        self.assertEqual(d["documents"][0]["title"], "测试制度05")
        self.assertTrue(d["doc_chunks"])
        self.assertTrue(
            all(c["document_id"] == d["documents"][0]["id"] for c in d["doc_chunks"])
        )
        self.assertEqual(d["deleted_ids"]["documents"], [])

        # since_version=0 → 全量自愈
        full = self.client.get(
            "/api/v1/kb/sync", params={"since_version": 0}, headers=bearer
        ).json()
        self.assertTrue(full["is_full"])
        self.assertEqual(len(full["documents"]), 20)

        # since_version=当前 → 空增量
        empty = self.client.get(
            "/api/v1/kb/sync", params={"since_version": 3}, headers=bearer
        ).json()
        self.assertFalse(empty["is_full"])
        self.assertEqual(empty["documents"], [])

        # 公开检索可用且键与 app/kb.py search() 对齐
        s = self.client.get(
            "/api/v1/kb/search", params={"q": "教务处"}, headers=bearer
        ).json()
        self.assertEqual(s["layer"], "public_cloud")
        self.assertEqual(s["kb_version"], 3)
        self.assertTrue(s["items"])
        item = s["items"][0]
        for key in (
            "chunk_id", "document_id", "title", "doc_no", "published",
            "source_url", "article_no", "chapter", "text", "snippet", "score",
        ):
            self.assertIn(key, item)

    def test_below_risk20_rejected(self):
        """文档数低于 RISK-20 整包拒绝"""
        token = self._device_token()
        self.assertEqual(self._publish(_payload(20)).status_code, 200)

        r = self._publish(_payload(19))
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["error"]["code"], "invalid_params")
        self.assertEqual(r.json()["error"]["details"]["reason"], "kb_min_documents")

        # 整包拒绝后线上版本号不变（仍为 1）
        m = self.client.get(
            "/api/v1/kb/manifest", headers={"Authorization": f"Bearer {token}"}
        ).json()
        self.assertEqual(m["version"], 1)

        # 空文档数组 / 缺 documents 同样拒绝
        self.assertEqual(self._publish({"documents": []}).status_code, 400)
        self.assertEqual(self._publish({}).status_code, 400)

    def test_admin_isolation_401_403(self):
        """管理员令牌与非管理员 401/403 隔离"""
        payload = _payload(20)
        token = self._device_token()

        # 普通设备令牌访问管理接口 → 403
        r_dev = self.client.post(
            "/api/v1/admin/kb/publish",
            json=payload,
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(r_dev.status_code, 403)

        # 无令牌 → 401
        r_none = self.client.post("/api/v1/admin/kb/publish", json=payload)
        self.assertEqual(r_none.status_code, 401)

        # 错误管理令牌 → 401
        r_bad = self.client.post(
            "/api/v1/admin/kb/publish", json=payload, headers={"X-Admin-Token": "wrong"}
        )
        self.assertEqual(r_bad.status_code, 401)

        # 正确管理令牌 → 200
        r_ok = self._publish(payload)
        self.assertEqual(r_ok.status_code, 200, r_ok.text)

        # 另一个管理接口对普通设备令牌同样隔离
        r_dev2 = self.client.post(
            "/api/v1/admin/adapters/publish",
            json={},
            headers={"Authorization": f"Bearer {token}"},
        )
        self.assertEqual(r_dev2.status_code, 403)

        # 发布成功写入了管理员审计
        conn = connect(self.settings.cloud_db_path, settings=self.settings)
        try:
            n = conn.execute(
                "SELECT COUNT(*) AS n FROM cloud_admin_audit WHERE action = 'publish_kb'"
            ).fetchone()["n"]
            self.assertGreaterEqual(n, 1)
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
