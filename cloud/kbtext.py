"""云端制度分片与中文二元组切词（复刻 app/kb.py 算法，零 app 导入）。

PRD 要求云端发布使用与 app/kb.py 完全相同的分片/索引算法，但 T-001 安全守卫
禁止 cloud/ 包 import 旧 app 模块，故在云端复刻同一份纯函数（行首「第X条」切条、
「第X章」记章节、无条结构回退按段落聚合；中文 2 字滑窗 + 单字成词 + 英数转小写）。
"""

from __future__ import annotations

import re
from typing import Any

CHAPTER_RE = re.compile(r"^第\s*([一二三四五六七八九十百零〇\d]+)\s*章\s*(.*)$")
ARTICLE_RE = re.compile(r"^第\s*([一二三四五六七八九十百零〇\d]+)\s*条")
_CN_NUM = {"零": 0, "〇": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5,
           "六": 6, "七": 7, "八": 8, "九": 9}


def chunk_document(text: str) -> list[dict[str, Any]]:
    """把一份制度文本切成条级 chunk（与 app/kb.py 逐行为一致）。"""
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
