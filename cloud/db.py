"""云端 SQLite 数据库连接、写事务锁与幂等初始化。"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import threading

from cloud.config import Settings, load_settings

WRITE_LOCK = threading.RLock()
_SCHEMA_PATH = Path(__file__).resolve().parent / "schema_cloud.sql"


def _resolve_db_path(
    db_path: str | Path | None = None,
    settings: Settings | None = None,
) -> Path:
    if db_path is not None:
        return Path(db_path)
    resolved_settings = settings if settings is not None else load_settings()
    return resolved_settings.cloud_db_path


def connect(
    db_path: str | Path | None = None,
    settings: Settings | None = None,
) -> sqlite3.Connection:
    """打开 cloud.db 连接并启用外键约束、忙等待超时与 WAL 日志模式。"""
    target = _resolve_db_path(db_path=db_path, settings=settings)
    if str(target) != ":memory:":
        target.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(target), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


@contextmanager
def write_transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """在模块级写锁保护下执行 BEGIN IMMEDIATE 写事务。"""
    with WRITE_LOCK:
        owns_tx = not conn.in_transaction
        if owns_tx:
            conn.execute("BEGIN IMMEDIATE")
        try:
            yield conn
            if owns_tx:
                conn.commit()
        except Exception:
            if owns_tx and conn.in_transaction:
                conn.rollback()
            raise


def init_db(
    db_path: str | Path | None = None,
    settings: Settings | None = None,
) -> None:
    """幂等执行 schema_cloud.sql 初始化云端 14 张业务表。"""
    schema_sql = _SCHEMA_PATH.read_text(encoding="utf-8")
    with WRITE_LOCK:
        conn = connect(db_path=db_path, settings=settings)
        try:
            conn.executescript(schema_sql)
            conn.execute("PRAGMA foreign_keys = ON")
        finally:
            conn.close()


def get_kb_version(conn: sqlite3.Connection) -> int:
    """查询 cloud_kb_packs 当前最大公开库版本号，无记录时返回 0。"""
    row = conn.execute(
        "SELECT COALESCE(MAX(version), 0) AS max_version FROM cloud_kb_packs"
    ).fetchone()
    if row is None:
        return 0
    return int(row["max_version"])
