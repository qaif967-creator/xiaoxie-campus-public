"""FastAPI 接口层。所有数据读取都经过这里，前端只调用 JSON API。"""
from __future__ import annotations

import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import agent, analysis, bootstrap, config, db, kb
from .weeks import monday_of_week, weekday_cn, week_of_date

STATIC_DIR = Path(__file__).with_name("static")
bootstrap.ensure_ready()

app = FastAPI(title="Campus Agent", version="0.1.0")
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


def _conn() -> sqlite3.Connection:
    return db.connect()


def _local(ts: str | None) -> str | None:
    """SQLite datetime('now') 存的是 UTC，展示时转成本地时间。"""
    if not ts:
        return None
    try:
        from datetime import datetime, timezone, timedelta
        dt = datetime.fromisoformat(ts)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone().strftime("%Y-%m-%d %H:%M")
    except Exception:
        return ts


def _sid(conn: sqlite3.Connection) -> int:
    st = db.active_student(conn)
    if not st:
        raise HTTPException(500, "没有学生记录")
    return st["id"]


# ------------------------------------------------------------------ 页面
@app.get("/")
def index():
    f = STATIC_DIR / "index.html"
    if not f.exists():
        return JSONResponse({"msg": "前端尚未构建"}, status_code=404)
    return FileResponse(f)


@app.get("/manifest.webmanifest")
def manifest():
    return FileResponse(STATIC_DIR / "manifest.webmanifest")


@app.get("/sw.js")
def sw():
    return FileResponse(STATIC_DIR / "sw.js", media_type="application/javascript")


# ------------------------------------------------------------------ 基础
@app.get("/api/health")
def health():
    return {"ok": True, "service": "campus-agent", "version": app.version}


@app.get("/api/home")
def home():
    conn = _conn()
    try:
        sid = _sid(conn)
        ov = analysis.today_overview(conn, sid)
        ov["notices"] = [dict(r) for r in conn.execute(
            "SELECT * FROM notices ORDER BY published DESC LIMIT 3").fetchall()]
        return ov
    finally:
        conn.close()


@app.get("/api/schedule")
def schedule(week: int | None = Query(default=None, ge=1, le=30)):
    conn = _conn()
    try:
        sid = _sid(conn)
        today = date.today()
        trow = conn.execute(
            "SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1",
            (today.isoformat(),)).fetchone()
        if not trow:
            return {"term": None, "week": 1, "days": []}
        start = date.fromisoformat(trow["start_date"])
        cur_week = week_of_date(start, today)
        week = week or cur_week
        sessions = analysis.sessions_in_week(conn, sid, trow["term"], week)
        monday = monday_of_week(start, week)
        days = []
        for i in range(1, 8):
            d = monday + timedelta(days=i - 1)
            days.append({
                "weekday": i, "label": weekday_cn(i),
                "date": d.isoformat(), "md": f"{d.month}/{d.day}",
                "is_today": d == today,
                "sessions": [s for s in sessions if s["weekday"] == i],
            })
        return {"term": trow["term"], "term_label": trow["label"], "week": week,
                "current_week": cur_week, "total_weeks": trow["weeks"], "days": days}
    finally:
        conn.close()


@app.get("/api/grades")
def grades():
    conn = _conn()
    try:
        sid = _sid(conn)
        return {
            "gpa": analysis.gpa_summary(conn, sid),
            "rows": analysis.grade_rows(conn, sid),
            "failed": analysis.failed_courses(conn, sid),
        }
    finally:
        conn.close()


@app.get("/api/credits")
def credits():
    conn = _conn()
    try:
        sid = _sid(conn)
        mods = analysis.credits_by_module(conn, sid)
        return {"by_module": mods, "total": round(sum(mods.values()), 1),
                "in_progress": analysis.in_progress_credits(conn, sid)}
    finally:
        conn.close()


@app.get("/api/progress")
def progress():
    conn = _conn()
    try:
        sid = _sid(conn)
        return analysis.graduation_check(conn, sid)
    finally:
        conn.close()


@app.get("/api/ddl")
def ddl(include_done: bool = False):
    conn = _conn()
    try:
        sid = _sid(conn)
        return {"items": analysis.ddl_list(conn, sid, include_done=include_done)}
    finally:
        conn.close()


class ToggleBody(BaseModel):
    done: bool


@app.post("/api/ddl/{item_id}/toggle")
def ddl_toggle(item_id: int, body: ToggleBody):
    conn = _conn()
    try:
        _sid(conn)
        conn.execute("UPDATE ddl_items SET status = ? WHERE id = ?",
                     ("done" if body.done else "open", item_id))
        conn.commit()
        return {"ok": True, "id": item_id, "done": body.done}
    finally:
        conn.close()


@app.get("/api/exams")
def exams():
    conn = _conn()
    try:
        sid = _sid(conn)
        return {"items": analysis.exams_upcoming(conn, sid)}
    finally:
        conn.close()


@app.get("/api/notices")
def notices():
    conn = _conn()
    try:
        return {"items": [dict(r) for r in conn.execute(
            "SELECT * FROM notices ORDER BY published DESC").fetchall()]}
    finally:
        conn.close()


@app.get("/api/services")
def services():
    conn = _conn()
    try:
        return {"items": [dict(r) for r in conn.execute(
            "SELECT * FROM campus_services ORDER BY id").fetchall()]}
    finally:
        conn.close()


@app.get("/api/sources")
def sources():
    conn = _conn()
    try:
        sid = _sid(conn)
        srcs = [dict(r) for r in conn.execute(
            "SELECT * FROM sources WHERE student_id = ? ORDER BY id", (sid,)).fetchall()]
        for s in srcs:
            s["last_sync_at"] = _local(s.get("last_sync_at"))
        logs = [dict(r) for r in conn.execute(
            "SELECT * FROM sync_logs WHERE student_id = ? ORDER BY id DESC LIMIT 20", (sid,)).fetchall()]
        for lg in logs:
            lg["started_at"] = _local(lg.get("started_at"))
            lg["finished_at"] = _local(lg.get("finished_at"))
        stats = kb.doc_stats(conn)
        return {"sources": srcs, "logs": logs, "kb": stats,
                "student": dict(db.active_student(conn))}
    finally:
        conn.close()


# ------------------------------------------------------------------ 知识库
@app.get("/api/kb/stats")
def kb_stats():
    conn = _conn()
    try:
        return kb.doc_stats(conn)
    finally:
        conn.close()


@app.get("/api/kb/search")
def kb_search(q: str = Query(min_length=1), limit: int = Query(default=5, le=20)):
    conn = _conn()
    try:
        return {"query": q, "items": kb.search(conn, q, limit=limit)}
    finally:
        conn.close()


@app.get("/api/docs")
def docs():
    conn = _conn()
    try:
        rows = conn.execute(
            """SELECT d.*, (SELECT COUNT(*) FROM doc_chunks c WHERE c.document_id = d.id) AS chunks
               FROM documents d ORDER BY d.id""").fetchall()
        return {"items": [dict(r) for r in rows]}
    finally:
        conn.close()


# ------------------------------------------------------------------ Agent
class AskBody(BaseModel):
    q: str
    use_llm: bool = False


@app.post("/api/ask")
def ask(body: AskBody):
    conn = _conn()
    try:
        sid = _sid(conn)
        res = agent.answer(conn, body.q, student_id=sid)
        if body.use_llm and res.get("citations") and agent.llm_available():
            polished = agent.llm_polish(body.q, res["answer"], res["citations"])
            if polished:
                res["answer"] = polished
                res["source"] = "llm"
        return res
    finally:
        conn.close()


# ------------------------------------------------------------------ 导出
@app.get("/api/export")
def export():
    conn = _conn()
    try:
        sid = _sid(conn)
        st = dict(db.active_student(conn))
        data = {
            "exported_at": date.today().isoformat(),
            "student": st,
            "grades": [dict(r) for r in conn.execute("SELECT * FROM grades WHERE student_id=?", (sid,))],
            "courses": [dict(r) for r in conn.execute("SELECT * FROM courses WHERE student_id=?", (sid,))],
            "ddl": [dict(r) for r in conn.execute("SELECT * FROM ddl_items WHERE student_id=?", (sid,))],
        }
        return JSONResponse(data, headers={
            "Content-Disposition": "attachment; filename=campus-agent-export.json"})
    finally:
        conn.close()
