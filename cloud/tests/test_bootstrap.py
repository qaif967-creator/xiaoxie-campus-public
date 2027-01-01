"""云端骨架初始化、启动安全自检与健康检查单元测试。"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from cloud.config import load_settings
from cloud.db import connect, init_db
from cloud.main import create_app

EXPECTED_CLOUD_14_TABLES = frozenset(
    {
        "documents",
        "doc_chunks",
        "doc_fts",
        "notices",
        "campus_services",
        "cloud_accounts",
        "cloud_invites",
        "cloud_devices",
        "cloud_quota_usage",
        "cloud_kb_packs",
        "cloud_time_windows",
        "cloud_calendar_events",
        "cloud_adapters",
        "cloud_admin_audit",
    }
)

FORBIDDEN_TABLES = frozenset(
    {
        # 12 张基线/个人表
        "students",
        "sources",
        "sync_logs",
        "terms",
        "courses",
        "sessions",
        "grades",
        "grad_requirements",
        "plan_courses",
        "student_facts",
        "exams",
        "ddl_items",
        # 10 张手机本地新增表
        "meta_kv",
        "jwxt_module_status",
        "sync_diff_events",
        "personal_todo_status",
        "local_credentials_optin",
        "biz_status_items",
        "time_windows",
        "calendar_events",
        "chat_conversations",
        "chat_messages",
    }
)

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent


def _base_env(db_path: Path) -> dict[str, str]:
    return {
        "CAMPUS_ADMIN_TOKEN": "valid-admin-token-0123456789abcdef-secure",
        "CLOUD_DB_PATH": str(db_path),
    }


class TestCloudBootstrap(unittest.TestCase):
    """云端 T-001 建表、自检与健康检查测试集。"""

    def test_cloud_14_tables_no_personal(self) -> None:
        """云端 14 表初始化零个人学业表"""
        with tempfile.TemporaryDirectory(prefix="campus_cloud_db_") as tmp_dir:
            db_path = Path(tmp_dir) / "cloud.db"

            init_db(db_path)
            # 连续执行两次验证幂等性
            init_db(db_path)

            conn = connect(db_path)
            try:
                rows = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                ).fetchall()
                all_tables = {str(row["name"]) for row in rows}
                logical_tables = {
                    name
                    for name in all_tables
                    if not name.startswith("doc_fts_") and name != "sqlite_sequence"
                }

                self.assertEqual(logical_tables, EXPECTED_CLOUD_14_TABLES)
                self.assertEqual(all_tables & FORBIDDEN_TABLES, set())

                fk_violations = conn.execute("PRAGMA foreign_key_check").fetchall()
                self.assertEqual(fk_violations, [])

                integrity = conn.execute("PRAGMA integrity_check").fetchone()
                self.assertIsNotNone(integrity)
                self.assertEqual(integrity[0], "ok")
            finally:
                conn.close()

    def test_startup_selfcheck_rejects_loopback_and_invalid_config(self) -> None:
        """启动自检拒绝模型回环地址"""
        with tempfile.TemporaryDirectory(prefix="campus_cloud_cfg_") as tmp_dir:
            safe_db = Path(tmp_dir) / "cloud.db"
            base = _base_env(safe_db)

            # 默认百炼地址正常通过
            default_settings = load_settings(base)
            self.assertEqual(
                default_settings.model_base_url,
                "https://dashscope.aliyuncs.com/compatible-mode/v1",
            )
            self.assertEqual(default_settings.quota_daily_default, 20)
            self.assertFalse(default_settings.invite_required)

            # 非法或回环模型地址一律拒绝
            rejected_urls = [
                "http://127.0.0.1:3000/v1",
                "http://localhost:3000/v1",
                "https://127.0.0.1/v1",
                "http://dashscope.aliyuncs.com/compatible-mode/v1",
            ]
            for bad_url in rejected_urls:
                env = dict(base, CAMPUS_MODEL_BASE_URL=bad_url)
                with self.subTest(bad_url=bad_url):
                    with self.assertRaises(RuntimeError):
                        load_settings(env)

            # 管理员令牌不足 32 位拒绝且错误消息不泄露明文
            short_secret = "too-short-secret-token"
            with self.assertRaises(RuntimeError) as ctx:
                load_settings(dict(base, CAMPUS_ADMIN_TOKEN=short_secret))
            self.assertNotIn(short_secret, str(ctx.exception))

            # 配额边界校验
            for bad_quota in ("0", "1001", "abc"):
                with self.subTest(bad_quota=bad_quota):
                    with self.assertRaises(RuntimeError):
                        load_settings(dict(base, QUOTA_DAILY_DEFAULT=bad_quota))

            ok_quota_settings = load_settings(dict(base, QUOTA_DAILY_DEFAULT="20"))
            self.assertEqual(ok_quota_settings.quota_daily_default, 20)

            # 受保护旧本地库与隔离目录拒绝
            legacy_repo_db = _REPO_ROOT / "data" / "campus.db"
            for forbidden_db in (
                str(legacy_repo_db),
                "/opt/job-auto/x.db",
                "/opt/campus-agent/current/data/campus.db",
            ):
                with self.subTest(forbidden_db=forbidden_db):
                    with self.assertRaises(RuntimeError):
                        load_settings(dict(base, CLOUD_DB_PATH=forbidden_db))

    def test_health_endpoint_returns_fixed_service(self) -> None:
        """健康检查返回固定 service 字段"""
        with tempfile.TemporaryDirectory(prefix="campus_cloud_health_") as tmp_dir:
            db_path = Path(tmp_dir) / "cloud.db"
            env = _base_env(db_path)
            settings = load_settings(env)
            self.assertEqual(settings.model_api_key, "")

            test_app = create_app(settings)
            with TestClient(test_app) as client:
                resp = client.get("/api/v1/health")
                self.assertEqual(resp.status_code, 200)
                data = resp.json()

                self.assertIs(data["ok"], True)
                self.assertEqual(data["service"], "campus-agent-cloud")
                self.assertEqual(data["version"], "1.0.0")
                self.assertEqual(data["kb_version"], 0)
                self.assertEqual(data["min_app_version"], "1.0.0")
                self.assertIsNone(data["android_apk_url"])
                self.assertIsInstance(data["time"], str)

                parsed_time = datetime.fromisoformat(data["time"])
                self.assertIsNotNone(parsed_time.tzinfo)
                self.assertIn("+00:00", data["time"])

                self.assertNotIn("sk-", resp.text)
                self.assertNotIn(settings.admin_token, resp.text)

            # CORS 通配符 * 启动拒绝
            with self.assertRaises(RuntimeError):
                load_settings(dict(env, CAMPUS_CORS_ORIGINS="*"))


if __name__ == "__main__":
    unittest.main()
