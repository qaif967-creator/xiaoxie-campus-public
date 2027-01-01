"""云端公开知识库发布、增量同步与 FTS 检索（T-004 / R-10、R-11、R-16）。

分片/切词/检索算法在 cloud/kbtext.py 复刻 app/kb.py（T-001 安全守卫禁止 cloud 包
import 旧 app 模块）。发布执行 RISK-20 门槛（>=20 篇整包校验），快照规范化与
SHA-256 口径按 PRD 05 §4.3.2：canonical_json = json.dumps(sort_keys=True,
separators=(",", ":"), ensure_ascii=False)。增量 diff 按 §4.3.3：documents 按
id、notices 按 url、campus_services 按 entry_url、time_windows 按 window_id、
calendar_events 按 event_id 做集合差，doc_chunks 始终按整篇文档粒度重发。
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import re
import sqlite3
from typing import Any
from urllib.parse import urlparse

from cloud.db import write_transaction
from cloud.kbtext import bigrams, chunk_document, fts_tokens
from cloud.protocol import CloudError

KB_MIN_DOCUMENTS = 20  # RISK-20
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_OFFICIAL_SUFFIX = "swupl.edu.cn"
_SNAPSHOT_KEYS = ("documents", "doc_chunks", "notices", "campus_services", "time_windows", "calendar_events")


def canonical_json(obj: Any) -> str:
    """PRD 05 §4.3.2 规范化 JSON：键按字典序递归排序、紧凑分隔、非 ASCII 不转义。"""
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _bad(reason: str, message: str, fields: list[str] | None = None) -> CloudError:
    details: dict[str, Any] = {"reason": reason}
    if fields:
        details["invalid_fields"] = fields
    return CloudError(400, "invalid_params", message, details=details)


def _check_official_url(url: Any, field: str) -> str:
    if not isinstance(url, str) or not url.strip():
        raise _bad("missing_source_url", f"{field} 必填且不能为空", [field])
    cleaned = url.strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not (parsed.hostname or "").endswith(_OFFICIAL_SUFFIX):
        raise _bad("source_url_not_official", f"{field} 必须为官方域（*.{_OFFICIAL_SUFFIX}）", [field])
    return cleaned


def _s(v: Any, field: str, *, required: bool = False, max_len: int = 500) -> str | None:
    if v is None:
        if required:
            raise _bad("missing_field", f"{field} 必填", [field])
        return None
    if not isinstance(v, str):
        raise _bad("invalid_field", f"{field} 必须为字符串", [field])
    if required and not v.strip():
        raise _bad("invalid_field", f"{field} 必须为非空字符串", [field])
    if len(v) > max_len:
        raise _bad("field_too_long", f"{field} 长度超限", [field])
    return v


def _stable_doc_id(source_url: str) -> int:
    """按 source_url 稳定派生文档 id：跨发布版本保持不变，使增量 diff 最小化。"""
    return int(sha256_hex(source_url)[:12], 16)


def publish_kb(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    """整包校验 + 原子发布公开知识库快照（PRD 05 §4.2 admin/kb/publish 契约）。"""
    if not isinstance(payload, dict):
        raise _bad("schema_invalid", "发布请求体必须为 JSON 对象")
    docs_in = payload.get("documents")
    chunks_in = payload.get("doc_chunks")
    if not isinstance(docs_in, list) or not docs_in:
        raise _bad("missing_documents", "documents 必填且为非空数组")
    if len(docs_in) < KB_MIN_DOCUMENTS:
        raise CloudError(
            400,
            "invalid_params",
            f"公开库文档数 {len(docs_in)} 低于 RISK-20 门槛 {KB_MIN_DOCUMENTS} 份，整包拒绝",
            details={"reason": "kb_min_documents", "doc_count": len(docs_in)},
        )
    if chunks_in is not None and not isinstance(chunks_in, list):
        raise _bad("doc_chunks_invalid", "doc_chunks 必须为数组")

    has_inline_text = any(
        isinstance(d, dict) and isinstance(d.get("text"), str) and d.get("text").strip()
        for d in docs_in
    )
    if chunks_in is not None and has_inline_text:
        raise _bad("text_and_chunks_mutually_exclusive", "documents[].text 与顶层 doc_chunks 二选一互斥")
    if chunks_in is None and not has_inline_text:
        raise _bad("missing_text", "documents[].text 必填（或改用顶层 doc_chunks 模式）")

    seen_urls: set[str] = set()
    docs: list[dict[str, Any]] = []
    for idx, d in enumerate(docs_in):
        if not isinstance(d, dict):
            raise _bad("document_invalid", f"documents[{idx}] 必须为对象")
        title = _s(d.get("title"), f"documents[{idx}].title", required=True, max_len=300)
        source_url = _check_official_url(d.get("source_url"), f"documents[{idx}].source_url")
        if source_url in seen_urls:
            raise _bad("duplicate_source_url", f"documents[{idx}].source_url 重复", ["source_url"])
        seen_urls.add(source_url)
        text = ""
        if chunks_in is None:
            text = _s(d.get("text"), f"documents[{idx}].text", required=True, max_len=500000) or ""
        docs.append(
            {
                "title": title,
                "doc_no": _s(d.get("doc_no"), f"documents[{idx}].doc_no", max_len=200),
                "issuer": _s(d.get("issuer"), f"documents[{idx}].issuer", max_len=200),
                "category": _s(d.get("category"), f"documents[{idx}].category", max_len=100),
                "published": _s(d.get("published"), f"documents[{idx}].published", max_len=40),
                "source_url": source_url,
                "file": _s(d.get("file"), f"documents[{idx}].file", max_len=300),
                "text": text,
            }
        )

    per_doc_chunks: dict[int, list[dict[str, Any]]] = {}
    if chunks_in is not None:
        for c in chunks_in:
            if not isinstance(c, dict):
                raise _bad("doc_chunks_invalid", "doc_chunks[] 元素必须为对象")
            di = c.get("doc_index")
            if not isinstance(di, int) or isinstance(di, bool) or not (0 <= di < len(docs)):
                raise _bad("doc_index_invalid", "doc_chunks[].doc_index 必须指向 documents 下标")
            text = _s(c.get("text"), "doc_chunks[].text", required=True, max_len=200000) or ""
            per_doc_chunks.setdefault(di, []).append(
                {
                    "article_no": _s(c.get("article_no"), "doc_chunks[].article_no", max_len=100),
                    "chapter": _s(c.get("chapter"), "doc_chunks[].chapter", max_len=200),
                    "text": text,
                }
            )
        for i in range(len(docs)):
            if not per_doc_chunks.get(i):
                raise _bad("doc_without_chunks", f"documents[{i}] 在 doc_chunks 模式下至少需要 1 条非空切片")

    notice_rows: list[dict[str, Any]] = []
    for idx, n in enumerate(payload.get("notices") or []):
        if not isinstance(n, dict):
            raise _bad("notice_invalid", f"notices[{idx}] 必须为对象")
        notice_rows.append(
            {
                "title": _s(n.get("title"), f"notices[{idx}].title", required=True, max_len=300),
                "url": _check_official_url(n.get("url"), f"notices[{idx}].url"),
                "published": _s(n.get("published"), f"notices[{idx}].published", max_len=40),
                "category": _s(n.get("category"), f"notices[{idx}].category", max_len=100),
                "summary": _s(n.get("summary"), f"notices[{idx}].summary", max_len=1000),
            }
        )

    service_rows: list[dict[str, Any]] = []
    for idx, sv in enumerate(payload.get("campus_services") or []):
        if not isinstance(sv, dict):
            raise _bad("service_invalid", f"campus_services[{idx}] 必须为对象")
        service_rows.append(
            {
                "name": _s(sv.get("name"), f"campus_services[{idx}].name", required=True, max_len=200),
                "category": _s(sv.get("category"), f"campus_services[{idx}].category", max_len=100),
                "entry_url": _check_official_url(sv.get("entry_url"), f"campus_services[{idx}].entry_url"),
                "description": _s(sv.get("description"), f"campus_services[{idx}].description", max_len=1000),
                "is_official": sv.get("is_official", 1) if isinstance(sv.get("is_official"), int) else 1,
            }
        )

    now = _now_iso()
    tw_rows: list[dict[str, Any]] = []
    for idx, tw in enumerate(payload.get("time_windows") or []):
        if not isinstance(tw, dict):
            raise _bad("time_window_invalid", f"time_windows[{idx}] 必须为对象")
        title = _s(tw.get("title"), f"time_windows[{idx}].title", required=True, max_len=300)
        category = _s(tw.get("category"), f"time_windows[{idx}].category", required=True, max_len=100)
        source_url = _check_official_url(tw.get("source_url"), f"time_windows[{idx}].source_url")
        start_at = _s(tw.get("start_at"), f"time_windows[{idx}].start_at", max_len=40)
        end_at = _s(tw.get("end_at"), f"time_windows[{idx}].end_at", max_len=40)
        if not start_at and not end_at:
            raise _bad("window_time_missing", "time_windows 的 start_at 与 end_at 至少一个非空")
        window_id = _s(tw.get("window_id"), f"time_windows[{idx}].window_id", max_len=64)
        if not window_id:
            window_id = sha256_hex(title + (start_at or ""))[:16]
        tw_rows.append(
            {
                "window_id": window_id,
                "title": title,
                "category": category,
                "start_at": start_at,
                "end_at": end_at,
                "target_scope": _s(tw.get("target_scope"), f"time_windows[{idx}].target_scope", max_len=200),
                "source_url": source_url,
                "source_title": _s(tw.get("source_title"), f"time_windows[{idx}].source_title", max_len=300),
                "summary": _s(tw.get("summary"), f"time_windows[{idx}].summary", max_len=1000),
                "published": _s(tw.get("published"), f"time_windows[{idx}].published", max_len=40),
                "updated_at": now,
            }
        )

    ce_rows: list[dict[str, Any]] = []
    for idx, ce in enumerate(payload.get("calendar_events") or []):
        if not isinstance(ce, dict):
            raise _bad("calendar_event_invalid", f"calendar_events[{idx}] 必须为对象")
        title = _s(ce.get("title"), f"calendar_events[{idx}].title", required=True, max_len=300)
        event_date = _s(ce.get("event_date"), f"calendar_events[{idx}].event_date", required=True, max_len=10)
        if not _DATE_RE.fullmatch(event_date or ""):
            raise _bad("event_date_invalid", "calendar_events[].event_date 必须为 YYYY-MM-DD")
        event_id = _s(ce.get("event_id"), f"calendar_events[{idx}].event_id", max_len=64)
        if not event_id:
            event_id = sha256_hex(title + event_date)[:16]
        ce_rows.append(
            {
                "event_id": event_id,
                "title": title,
                "event_date": event_date,
                "end_date": _s(ce.get("end_date"), f"calendar_events[{idx}].end_date", max_len=10),
                "term": _s(ce.get("term"), f"calendar_events[{idx}].term", max_len=40),
                "category": _s(ce.get("category"), f"calendar_events[{idx}].category", max_len=100),
                "source_url": _s(ce.get("source_url"), f"calendar_events[{idx}].source_url", max_len=500),
                "updated_at": now,
            }
        )

    rollback_of = payload.get("rollback_of_version")
    if rollback_of is not None:
        if not isinstance(rollback_of, int) or isinstance(rollback_of, bool) or rollback_of < 1:
            raise _bad("rollback_invalid", "rollback_of_version 必须为正整数")
        row = conn.execute("SELECT 1 FROM cloud_kb_packs WHERE version = ?", (rollback_of,)).fetchone()
        if row is None:
            raise _bad("rollback_version_missing", f"rollback_of_version={rollback_of} 不在保留快照集合中")

    prev = conn.execute(
        "SELECT version, sha256, pack_json FROM cloud_kb_packs ORDER BY version DESC LIMIT 1"
    ).fetchone()
    prev_pack: dict[str, Any] | None = json.loads(prev["pack_json"]) if prev else None

    # 组装快照：未变化文档沿用上次 fetched_at（updated_at 同理），保证 diff 最小化
    doc_rows: list[dict[str, Any]] = []
    chunk_rows: list[dict[str, Any]] = []
    prev_docs_by_url = {d["source_url"]: d for d in (prev_pack or {}).get("documents", [])}
    prev_chunks_by_doc: dict[int, list[dict[str, Any]]] = {}
    if prev_pack:
        for pc in prev_pack["doc_chunks"]:
            prev_chunks_by_doc.setdefault(pc["document_id"], []).append(pc)

    for i, d in enumerate(docs):
        doc_id = _stable_doc_id(d["source_url"])
        chunks = per_doc_chunks.get(i) if chunks_in is not None else chunk_document(d["text"])
        joined = "\n".join(c["text"] for c in chunks)
        fetched_at = now
        pd = prev_docs_by_url.get(d["source_url"])
        if pd is not None:
            prev_joined = "\n".join(
                pc["text"] for pc in prev_chunks_by_doc.get(pd["id"], [])
            )
            same_content = (
                pd.get("chars") == len(joined)
                and prev_joined == joined
                and all(pd.get(k) == d.get(k) for k in ("title", "doc_no", "issuer", "category", "published", "file"))
            )
            if same_content:
                fetched_at = pd.get("fetched_at", now)
        doc_rows.append(
            {
                "id": doc_id,
                "title": d["title"],
                "doc_no": d["doc_no"],
                "issuer": d["issuer"],
                "category": d["category"],
                "published": d["published"],
                "source_url": d["source_url"],
                "chars": len(joined),
                "file": d["file"],
                "fetched_at": fetched_at,
            }
        )
        for ci, c in enumerate(chunks):
            chunk_rows.append(
                {
                    "id": doc_id * 10000 + ci,
                    "document_id": doc_id,
                    "article_no": c["article_no"],
                    "chapter": c["chapter"],
                    "text": c["text"],
                }
            )

    prev_tw_by_id = {r["window_id"]: r for r in (prev_pack or {}).get("time_windows", [])}
    for r in tw_rows:
        pr = prev_tw_by_id.get(r["window_id"])
        if pr is not None and all(pr.get(k) == r.get(k) for k in r if k != "updated_at"):
            r["updated_at"] = pr["updated_at"]
    prev_ce_by_id = {r["event_id"]: r for r in (prev_pack or {}).get("calendar_events", [])}
    for r in ce_rows:
        pr = prev_ce_by_id.get(r["event_id"])
        if pr is not None and all(pr.get(k) == r.get(k) for k in r if k != "updated_at"):
            r["updated_at"] = pr["updated_at"]

    pack = {
        "documents": doc_rows,
        "doc_chunks": chunk_rows,
        "notices": notice_rows,
        "campus_services": service_rows,
        "time_windows": tw_rows,
        "calendar_events": ce_rows,
    }
    sha = sha256_hex(canonical_json(pack))
    prev_version = int(prev["version"]) if prev else None
    unchanged = bool(prev) and prev["sha256"] == sha
    version = prev_version + 1 if prev_version is not None else 1

    with write_transaction(conn):
        conn.execute(
            "INSERT INTO cloud_kb_packs (version, sha256, doc_count, notice_count, window_count, pack_json, published_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 'admin', ?)",
            (version, sha, len(doc_rows), len(notice_rows), len(tw_rows), canonical_json(pack), now),
        )
        conn.execute(
            "DELETE FROM cloud_kb_packs WHERE version NOT IN "
            "(SELECT version FROM cloud_kb_packs ORDER BY version DESC LIMIT 3)"
        )
        # 同步物化公开表（供 /kb/search FTS 检索与云端自身读取）
        conn.execute("DELETE FROM doc_fts")
        conn.execute("DELETE FROM doc_chunks")
        conn.execute("DELETE FROM documents")
        conn.execute("DELETE FROM notices")
        conn.execute("DELETE FROM campus_services")
        conn.execute("DELETE FROM cloud_time_windows")
        conn.execute("DELETE FROM cloud_calendar_events")
        for d in doc_rows:
            conn.execute(
                "INSERT INTO documents (id, title, doc_no, issuer, category, published, "
                "source_url, chars, file, fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (
                    d["id"], d["title"], d["doc_no"], d["issuer"], d["category"],
                    d["published"], d["source_url"], d["chars"], d["file"], d["fetched_at"],
                ),
            )
        for c in chunk_rows:
            conn.execute(
                "INSERT INTO doc_chunks (id, document_id, article_no, chapter, text) "
                "VALUES (?,?,?,?,?)",
                (c["id"], c["document_id"], c["article_no"], c["chapter"], c["text"]),
            )
            conn.execute(
                "INSERT INTO doc_fts (tokens, chunk_id) VALUES (?, ?)",
                (fts_tokens(c["text"]), c["id"]),
            )
        for n in notice_rows:
            conn.execute(
                "INSERT INTO notices (title, url, published, source, category, summary, is_demo) "
                "VALUES (?, ?, ?, 'cloud_kb', ?, ?, 0)",
                (n["title"], n["url"], n["published"], n["category"], n["summary"]),
            )
        for sv in service_rows:
            conn.execute(
                "INSERT INTO campus_services (name, category, entry_url, description, is_official) "
                "VALUES (?, ?, ?, ?, ?)",
                (sv["name"], sv["category"], sv["entry_url"], sv["description"], sv["is_official"]),
            )
        for tw in tw_rows:
            conn.execute(
                "INSERT INTO cloud_time_windows (window_id, title, category, start_at, end_at, "
                "target_scope, source_url, source_title, summary, published, updated_at) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                tuple(
                    tw[k]
                    for k in ("window_id", "title", "category", "start_at", "end_at",
                              "target_scope", "source_url", "source_title", "summary", "published", "updated_at")
                ),
            )
        for ce in ce_rows:
            conn.execute(
                "INSERT INTO cloud_calendar_events (event_id, title, event_date, end_date, term, "
                "category, source_url, updated_at) VALUES (?,?,?,?,?,?,?,?)",
                tuple(
                    ce[k]
                    for k in ("event_id", "title", "event_date", "end_date", "term",
                              "category", "source_url", "updated_at")
                ),
            )
        conn.execute(
            "INSERT INTO cloud_admin_audit (actor, action, target, detail_json, ip_hash, created_at) "
            "VALUES ('admin', 'publish_kb', ?, ?, NULL, ?)",
            (
                str(version),
                canonical_json(
                    {
                        "version": version,
                        "sha256": sha,
                        "doc_count": len(doc_rows),
                        "unchanged": unchanged,
                        "rollback_of_version": rollback_of,
                    }
                ),
                now,
            ),
        )

    return {
        "ok": True,
        "version": version,
        "prev_version": prev_version,
        "sha256": sha,
        "doc_count": len(doc_rows),
        "notice_count": len(notice_rows),
        "window_count": len(tw_rows),
        "calendar_event_count": len(ce_rows),
        "created_at": now,
        "unchanged": unchanged,
    }


def _empty_deleted() -> dict[str, list]:
    return {"documents": [], "notices": [], "campus_services": [], "time_windows": [], "calendar_events": []}


def kb_manifest(conn: sqlite3.Connection) -> dict[str, Any]:
    """当前公开库版本摘要（未发布时 version=0、sha256 空串）。"""
    row = conn.execute(
        "SELECT version, sha256, doc_count, notice_count, window_count, pack_json, created_at "
        "FROM cloud_kb_packs ORDER BY version DESC LIMIT 1"
    ).fetchone()
    if row is None:
        return {
            "version": 0,
            "sha256": "",
            "doc_count": 0,
            "notice_count": 0,
            "window_count": 0,
            "calendar_event_count": 0,
            "published_at": None,
            "min_kb_version_for_delta": 0,
        }
    pack = json.loads(row["pack_json"])
    versions = [int(r["version"]) for r in conn.execute("SELECT version FROM cloud_kb_packs")]
    return {
        "version": int(row["version"]),
        "sha256": row["sha256"],
        "doc_count": int(row["doc_count"]),
        "notice_count": int(row["notice_count"]),
        "window_count": int(row["window_count"]),
        "calendar_event_count": len(pack.get("calendar_events", [])),
        "published_at": row["created_at"],
        "min_kb_version_for_delta": min(versions),
    }


def _diff_rows(since_rows: list, cur_rows: list, key: str) -> tuple[list, list]:
    since_by = {r[key]: r for r in since_rows}
    cur_by = {r[key]: r for r in cur_rows}
    changed = [r for k, r in cur_by.items() if since_by.get(k) != r]
    deleted = [k for k in since_by if k not in cur_by]
    return sorted(changed, key=lambda r: r[key]), sorted(deleted)


def kb_sync(conn: sqlite3.Connection, since_version: int) -> dict[str, Any]:
    """公开库增量/全量同步，is_full 判定与 diff 规则严格按 PRD 05 §4.3.3。"""
    if not isinstance(since_version, int) or isinstance(since_version, bool) or since_version < 0:
        raise _bad("invalid_since_version", "since_version 必须为 >=0 的整数")
    server_time = _now_iso()
    cur_row = conn.execute(
        "SELECT version, sha256, pack_json FROM cloud_kb_packs ORDER BY version DESC LIMIT 1"
    ).fetchone()
    cur = int(cur_row["version"]) if cur_row else 0
    retained = {int(r["version"]) for r in conn.execute("SELECT version FROM cloud_kb_packs")}

    if cur == 0:
        return {
            "version": 0,
            "since_version": since_version,
            "is_full": True,
            "sha256": "",
            **{k: [] for k in _SNAPSHOT_KEYS},
            "deleted_ids": _empty_deleted(),
            "server_time": server_time,
        }
    cur_pack = json.loads(cur_row["pack_json"])
    if since_version == cur:
        return {
            "version": cur,
            "since_version": since_version,
            "is_full": False,
            "sha256": cur_row["sha256"],
            **{k: [] for k in _SNAPSHOT_KEYS},
            "deleted_ids": _empty_deleted(),
            "server_time": server_time,
        }
    if 0 < since_version < cur and since_version in retained:
        since_row = conn.execute(
            "SELECT pack_json FROM cloud_kb_packs WHERE version = ?", (since_version,)
        ).fetchone()
        since_pack = json.loads(since_row["pack_json"])
        since_doc_by_id = {d["id"]: d for d in since_pack["documents"]}
        cur_doc_by_id = {d["id"]: d for d in cur_pack["documents"]}
        changed_docs = sorted(
            (d for did, d in cur_doc_by_id.items() if since_doc_by_id.get(did) != d),
            key=lambda d: d["id"],
        )
        deleted_docs = sorted(did for did in since_doc_by_id if did not in cur_doc_by_id)
        changed_ids = {d["id"] for d in changed_docs}
        changed_chunks = [c for c in cur_pack["doc_chunks"] if c["document_id"] in changed_ids]
        notices, del_notices = _diff_rows(since_pack["notices"], cur_pack["notices"], "url")
        services, del_services = _diff_rows(since_pack["campus_services"], cur_pack["campus_services"], "entry_url")
        tws, del_tws = _diff_rows(since_pack["time_windows"], cur_pack["time_windows"], "window_id")
        ces, del_ces = _diff_rows(since_pack["calendar_events"], cur_pack["calendar_events"], "event_id")
        return {
            "version": cur,
            "since_version": since_version,
            "is_full": False,
            "sha256": cur_row["sha256"],
            "documents": changed_docs,
            "doc_chunks": changed_chunks,
            "notices": notices,
            "campus_services": services,
            "time_windows": tws,
            "calendar_events": ces,
            "deleted_ids": {
                "documents": deleted_docs,
                "notices": del_notices,
                "campus_services": del_services,
                "time_windows": del_tws,
                "calendar_events": del_ces,
            },
            "server_time": server_time,
        }
    # 其余一切情况（since==0、since>cur、快照已被裁剪）：自愈全量
    return {
        "version": cur,
        "since_version": since_version,
        "is_full": True,
        "sha256": cur_row["sha256"],
        **{k: cur_pack[k] for k in _SNAPSHOT_KEYS},
        "deleted_ids": _empty_deleted(),
        "server_time": server_time,
    }


# ---- 检索（复刻 app/kb.py 算法） ----
_QWORD_RE = re.compile(
    r"(请问|麻烦|帮我|帮忙|查询|查一下|想知道|我想|我要|我该|应该|需要|什么|怎么|怎样|如何|"
    r"哪些|哪个|哪里|哪儿|多少|是否|能不能|能否|可以|有没有|可不可以|吗|呢|啊|吧|的|了|"
    r"[？?。，,、！!：:；;（）()《》\s]+)"
)


def _clean_query(q: str) -> str:
    c = _QWORD_RE.sub("", q or "")
    return c if len(bigrams(c)) >= 2 else (q or "")


def _fts_query(text: str) -> str:
    toks = list(dict.fromkeys(bigrams(_clean_query(text))))[:24]
    if not toks:
        return ""
    return " OR ".join('"' + t.replace('"', '""') + '"' for t in toks)


def _snippet(text: str, q: str, width: int = 220) -> str:
    flat = text.replace("\n", " ")
    if len(flat) <= width:
        return flat
    toks = [t for t in dict.fromkeys(bigrams(_clean_query(q))) if len(t) == 2]
    pos = -1
    for t in toks:
        pos = flat.find(t)
        if pos >= 0:
            break
    if pos < 0:
        return flat[:width] + "…"
    start = max(0, pos - width // 3)
    end = min(len(flat), start + width)
    return ("…" if start > 0 else "") + flat[start:end] + ("…" if end < len(flat) else "")


def kb_search(conn: sqlite3.Connection, query: str, limit: int = 8) -> dict[str, Any]:
    """公开库 FTS 检索；返回元素键与 app/kb.py search() 完全对齐。"""
    raw = query or ""
    if len(raw) > 200:
        raise CloudError(413, "payload_too_large", "查询过长，请精简到 200 字以内再试")
    q = raw.strip()
    if not q:
        raise _bad("empty_query", "查询词不能为空")
    if not isinstance(limit, int) or isinstance(limit, bool) or not (1 <= limit <= 20):
        raise _bad("invalid_limit", "limit 必须为 1..20 的整数")

    kb_version = int(
        conn.execute("SELECT COALESCE(MAX(version), 0) AS v FROM cloud_kb_packs").fetchone()["v"]
    )
    match = _fts_query(q)
    items: list[dict[str, Any]] = []
    if match:
        rows = conn.execute(
            """SELECT c.id AS chunk_id, c.article_no, c.chapter, c.text,
                      d.id AS document_id, d.title, d.doc_no, d.published, d.source_url,
                      bm25(doc_fts) AS rank
               FROM doc_fts
               JOIN doc_chunks c ON c.id = doc_fts.chunk_id
               JOIN documents d ON d.id = c.document_id
               WHERE doc_fts MATCH ?
               ORDER BY rank LIMIT 60""",
            (match,),
        ).fetchall()
        if rows:
            qset = set(bigrams(_clean_query(q)))
            qflat = re.sub(r"\s+", "", _clean_query(q))
            ranks = [float(r["rank"]) for r in rows]
            lo, hi = min(ranks), max(ranks)
            span = (hi - lo) or 1.0
            scored = []
            for r in rows:
                cset = set(bigrams(r["text"]))
                coverage = len(qset & cset) / max(1, len(qset))
                bm_norm = (r["rank"] - lo) / span
                score = coverage * 0.72 + (1 - bm_norm) * 0.23
                if qflat and qflat in re.sub(r"\s+", "", r["text"]):
                    score += 0.15
                if len(r["text"]) > 900:
                    score -= 0.04
                scored.append((min(score, 1.0), r))
            scored.sort(key=lambda x: x[0], reverse=True)
            for score, r in scored[:limit]:
                items.append(
                    {
                        "chunk_id": r["chunk_id"],
                        "document_id": r["document_id"],
                        "title": r["title"],
                        "doc_no": r["doc_no"],
                        "published": r["published"],
                        "source_url": r["source_url"],
                        "article_no": r["article_no"],
                        "chapter": r["chapter"],
                        "text": r["text"],
                        "snippet": _snippet(r["text"], q),
                        "score": round(score, 3),
                    }
                )
    return {
        "query": raw,
        "items": items,
        "layer": "public_cloud",
        "kb_version": kb_version,
        "server_time": _now_iso(),
    }
