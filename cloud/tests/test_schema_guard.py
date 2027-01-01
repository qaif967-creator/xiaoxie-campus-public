"""云端 DDL 零个人表守卫与旧本地库/旧模块隔离校验。"""

from __future__ import annotations

import ast
from pathlib import Path
import re
import unittest

from cloud.config import load_settings

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
_CLOUD_DIR = _REPO_ROOT / "cloud"
_SCHEMA_SQL_PATH = _CLOUD_DIR / "schema_cloud.sql"

_CREATE_TABLE_RE = re.compile(
    r"CREATE\s+(?:VIRTUAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z0-9_]+)",
    flags=re.IGNORECASE,
)

EXPECTED_CLOUD_9_TABLES = frozenset(
    {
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

EXPECTED_PUBLIC_5_TABLES = frozenset(
    {
        "documents",
        "doc_chunks",
        "doc_fts",
        "notices",
        "campus_services",
    }
)

FORBIDDEN_TABLES = frozenset(
    {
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


class TestSchemaAndIsolationGuard(unittest.TestCase):
    """静态守卫：确保云端 DDL 不含个人表且云端代码不引用旧 app 包或旧本地库。"""

    def test_cloud_ddl_excludes_personal_tables(self) -> None:
        """云端 DDL 不含学生个人表"""
        sql_text = _SCHEMA_SQL_PATH.read_text(encoding="utf-8")
        declared_tables = set(_CREATE_TABLE_RE.findall(sql_text))

        self.assertEqual(declared_tables & FORBIDDEN_TABLES, set())
        self.assertTrue(EXPECTED_CLOUD_9_TABLES.issubset(declared_tables))
        self.assertEqual(
            declared_tables, EXPECTED_PUBLIC_5_TABLES | EXPECTED_CLOUD_9_TABLES
        )

    def test_cloud_package_does_not_reference_legacy_app_or_db(self) -> None:
        """云端库不引用旧本地 data/campus.db"""
        py_files = [
            path
            for path in _CLOUD_DIR.rglob("*.py")
            if "tests" not in path.relative_to(_CLOUD_DIR).parts
        ]
        self.assertTrue(py_files, "cloud/ 下必须存在业务 Python 源文件")

        for py_file in py_files:
            source = py_file.read_text(encoding="utf-8")
            tree = ast.parse(source, filename=str(py_file))
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        self.assertFalse(
                            alias.name == "app" or alias.name.startswith("app."),
                            f"{py_file} 禁止 import 旧 app 模块: {alias.name}",
                        )
                elif isinstance(node, ast.ImportFrom):
                    module = node.module or ""
                    self.assertFalse(
                        module == "app" or module.startswith("app."),
                        f"{py_file} 禁止 from app 导入旧模块: {module}",
                    )
                elif isinstance(node, ast.Attribute):
                    if (
                        isinstance(node.value, ast.Name)
                        and node.value.id == "app"
                        and node.attr in {"config", "db"}
                    ):
                        self.fail(f"{py_file} 禁止引用旧模块 app.{node.attr}")

        legacy_db_path = _REPO_ROOT / "data" / "campus.db"
        with self.assertRaises(RuntimeError):
            load_settings(
                {
                    "CAMPUS_ADMIN_TOKEN": "guard-test-admin-token-0123456789abcdef",
                    "CLOUD_DB_PATH": str(legacy_db_path),
                }
            )


if __name__ == "__main__":
    unittest.main()
