"""校园制度知识库：按“条”切分 + 中文二元组 FTS5 检索。

不引入 embedding / 向量库：制度文档查询靠的是精确词（“转专业”“第十五条”“重修”），
中文二元组 + BM25 在本地 SQLite 上效果足够，零外部依赖。
"""
from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any

from . import config

# ---- 切分规则 ----
CHAPTER_RE = re.compile(r"^第\s*([一二三四五六七八九十百零〇\d]+)\s*章\s*(.*)$")
ARTICLE_RE = re.compile(r"^第\s*([一二三四五六七八九十百零〇\d]+)\s*条")
_CN_NUM = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
           "六": 6, "七": 7, "八": 8, "九": 9}


def _cn_to_int(s: str) -> int | None:
    if s.isdigit():
        return int(s)
    if "十" in s:
        a, _, b = s.partition("十")
        tens = _CN_NUM.get(a, 1) if a else 1
        ones = _CN_NUM.get(b, 0) if b else 0
        return tens * 10 + ones
    if len(s) == 1:
        return _CN_NUM.get(s)
    return None


def article_sort_key(article_no: str | None) -> int:
    if not article_no:
        return 9999
    m = re.search(r"第\s*([一二三四五六七八九十百零〇\d]+)\s*条", article_no)
    if not m:
        return 9999
    v = _cn_to_int(m.group(1))
    return v if v is not None else 9999


def chunk_document(text: str) -> list[dict[str, Any]]:
    """把一份制度文本切成条级 chunk。

    规则：行首匹配“第X条”就开新块；行首“第X章”更新章节；其余行并入当前条。
    没有“条”结构的文档（方案/意见）退回按段落合并成块。
    """
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    chunks: list[dict[str, Any]] = []
    chapter = ""
    cur: dict[str, Any] | None = None

    for line in lines:
        if CHAPTER_RE.match(line) and len(line) < 60:
            chapter = line
            continue
        if ARTICLE_RE.match(line):
            if cur:
                chunks.append(cur)
            cur = {"article_no": ARTICLE_RE.match(line).group(0).replace(" ", ""),
                   "chapter": chapter, "lines": [line]}
        elif cur is not None:
            cur["lines"].append(line)

    if cur:
        chunks.append(cur)

    out = [{"article_no": c["article_no"], "chapter": c["chapter"],
            "text": "\n".join(c["lines"])} for c in chunks]

    if len(out) < 3:
        # 回退：按段落聚合，每块约 500 字
        out, buf, buf_len = [], [], 0
        for line in lines:
            buf.append(line)
            buf_len += len(line)
            if buf_len >= 500:
                out.append({"article_no": None, "chapter": "", "text": "\n".join(buf)})
                buf, buf_len = [], 0
        if buf:
            out.append({"article_no": None, "chapter": "", "text": "\n".join(buf)})
    return out


# ---- 中文切词（二元组，零依赖） ----
_RUN_RE = re.compile(r"[\u4e00-\u9fff]+|[A-Za-z0-9]+")
_HAN_RE = re.compile(r"^[\u4e00-\u9fff]+$")


def bigrams(text: str) -> list[str]:
    text = (text or "").replace("\u3000", " ")
    tokens: list[str] = []
    for run in _RUN_RE.findall(text):
        if _HAN_RE.match(run):
            if len(run) == 1:
                tokens.append(run)
            else:
                tokens.extend(run[i:i + 2] for i in range(len(run) - 1))
        else:
            tokens.append(run.lower())
    return tokens


def fts_tokens(text: str) -> str:
    return " ".join(bigrams(text))


# 问句里的虚词/疑问词，先剥掉再切词，减少噪声（如“转专业需要什么条件”→“转专业条件”）
_QWORD_RE = re.compile(
    r"(请问|麻烦|帮我|帮忙|查询|查一下|想知道|我想|我要|我该|应该|需要|什么|怎么|怎样|如何|"
    r"哪些|哪个|哪里|哪儿|多少|是否|能不能|能否|可以|有没有|可不可以|吗|呢|啊|吧|的|了|"
    r"[？?。，,、！!：:；;（）()《》\s]+)"
)


def _clean_query(q: str) -> str:
    c = _QWORD_RE.sub("", q or "")
    return c if len(bigrams(c)) >= 2 else (q or "")


# ---- 建索引 ----
def rebuild_index(conn: sqlite3.Connection, docs_dir: Path | None = None,
                  meta_path: Path | None = None) -> dict[str, int]:
    docs_dir = docs_dir or config.KB_DOCS_DIR
    meta_path = meta_path or (config.KB_META_DIR / "documents.json")
    conn.execute("DELETE FROM doc_fts")
    conn.execute("DELETE FROM doc_chunks")
    conn.execute("DELETE FROM documents")

    if not meta_path.exists():
        return {"documents": 0, "chunks": 0}
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    n_docs = n_chunks = 0
    for item in meta:
        f = docs_dir / item["file"]
        if not f.exists():
            continue
        text = f.read_text(encoding="utf-8")
        cur = conn.execute(
            """INSERT INTO documents(title, doc_no, issuer, category, published, source_url, chars, file, fetched_at)
               VALUES (?,?,?,?,?,?,?,?,datetime('now'))""",
            (item["title"], item.get("doc_no"), "西南政法大学", item.get("category"),
             item.get("date") or item.get("published"), item.get("url"), len(text), item["file"]),
        )
        doc_id = cur.lastrowid
        for ch in chunk_document(text):
            c = conn.execute(
                "INSERT INTO doc_chunks(document_id, article_no, chapter, text) VALUES (?,?,?,?)",
                (doc_id, ch["article_no"], ch["chapter"], ch["text"]),
            )
            conn.execute("INSERT INTO doc_fts(tokens, chunk_id) VALUES (?,?)",
                         (fts_tokens(ch["text"]), c.lastrowid))
            n_chunks += 1
        n_docs += 1
    conn.commit()
    return {"documents": n_docs, "chunks": n_chunks}


# ---- 检索 ----
def _fts_query(text: str) -> str:
    toks = list(dict.fromkeys(bigrams(_clean_query(text))))[:24]
    if not toks:
        return ""
    return " OR ".join('"' + t.replace('"', '""') + '"' for t in toks)


def _snippet(text: str, q: str, width: int = 220) -> str:
    flat = text.replace("\n", " ")
    if len(flat) <= width:
        return flat
    toks = [t for t in dict.fromkeys(bigrams(q)) if len(t) == 2]
    toks = [t for t in dict.fromkeys(bigrams(_clean_query(q))) if len(t) == 2] or toks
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


def search(conn: sqlite3.Connection, query: str, limit: int = 5) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not q:
        return []
    match = _fts_query(q)
    if not match:
        return []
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
    if not rows:
        return []

    qset = set(bigrams(_clean_query(q)))
    qflat = re.sub(r"\s+", "", _clean_query(q))
    ranks = [float(r["rank"]) for r in rows]
    lo, hi = min(ranks), max(ranks)
    span = (hi - lo) or 1.0

    scored = []
    for r in rows:
        cset = set(bigrams(r["text"]))
        coverage = len(qset & cset) / max(1, len(qset))
        bm_norm = (r["rank"] - lo) / span  # 越小越好 → 0..1
        score = coverage * 0.72 + (1 - bm_norm) * 0.23
        if qflat and qflat in re.sub(r"\s+", "", r["text"]):
            score += 0.15
        # 条款短文本更精确：轻微惩罚超长块
        if len(r["text"]) > 900:
            score -= 0.04
        scored.append((min(score, 1.0), r))

    scored.sort(key=lambda x: x[0], reverse=True)
    out = []
    for score, r in scored[:limit]:
        out.append({
            "chunk_id": r["chunk_id"], "document_id": r["document_id"],
            "title": r["title"], "doc_no": r["doc_no"], "published": r["published"],
            "source_url": r["source_url"], "article_no": r["article_no"],
            "chapter": r["chapter"], "text": r["text"],
            "snippet": _snippet(r["text"], q), "score": round(score, 3),
        })
    return out


def doc_stats(conn: sqlite3.Connection) -> dict[str, int]:
    d = conn.execute("SELECT COUNT(*) AS n FROM documents").fetchone()["n"]
    c = conn.execute("SELECT COUNT(*) AS n FROM doc_chunks").fetchone()["n"]
    a = conn.execute("SELECT COUNT(*) AS n FROM doc_chunks WHERE article_no IS NOT NULL").fetchone()["n"]
    return {"documents": d, "chunks": c, "articles": a}
