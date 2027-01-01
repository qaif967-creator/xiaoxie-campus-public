"""启动时确保数据库、演示数据、知识库索引都就绪（幂等）。"""
from __future__ import annotations

import sqlite3
from typing import Any

from . import config, db, kb, seeding


def ensure_ready(conn: sqlite3.Connection | None = None, force_seed: bool = False) -> dict[str, Any]:
    config.ensure_dirs()
    own = conn is None
    conn = conn or db.connect()
    try:
        db.init_db(conn)
        st = db.active_student(conn)
        if st is None or force_seed:
            seeding.seed_demo(conn, force=force_seed)
        stats = kb.doc_stats(conn)
        if stats["documents"] == 0 and (config.KB_META_DIR / "documents.json").exists():
            stats = kb.rebuild_index(conn)
        if conn.execute("SELECT COUNT(*) n FROM sources WHERE source_key='kb_jwc'").fetchone()["n"] == 0:
            st = db.active_student(conn)
            if st:
                conn.execute(
                    """INSERT OR IGNORE INTO sources(student_id,source_key,display_name,status,auth_mode,last_sync_at,note)
                       VALUES (?,?,?,?,?,datetime('now'),?)""",
                    (st["id"], "kb_jwc", "教务处制度知识库", "ok", "browser",
                     f"已收录 {stats['documents']} 份制度文件"))
                conn.commit()
        return {"ok": True, **stats}
    finally:
        if own:
            conn.close()
