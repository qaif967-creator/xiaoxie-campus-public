"""学业分析：学分、绩点、毕业要求匹配、课表与待办。

所有计算只读数据库里的真实字段，不调用模型，不猜测。
"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta
from typing import Any

from .weeks import (
    monday_of_week,
    parse_weeks,
    weekday_cn,
    week_of_date,
)

# 成绩等级 → 是否通过
PASS_TEXTS = {"优秀", "良好", "中等", "及格", "合格", "通过", "达到", "优", "良", "中", "合格"}


def _score_to_gpa(score: float | None) -> float | None:
    """百分制 → 4.0 绩点（演示用换算；学校有官方换算时以官方为准）。"""
    if score is None:
        return None
    if score >= 90:
        return 4.0
    if score >= 85:
        return 3.7
    if score >= 82:
        return 3.3
    if score >= 78:
        return 3.0
    if score >= 75:
        return 2.7
    if score >= 72:
        return 2.3
    if score >= 68:
        return 2.0
    if score >= 64:
        return 1.5
    if score >= 60:
        return 1.0
    return 0.0


def student_row(conn: sqlite3.Connection, student_id: int | None = None) -> sqlite3.Row | None:
    if student_id is None:
        return conn.execute("SELECT * FROM students ORDER BY is_demo ASC, id ASC LIMIT 1").fetchone()
    return conn.execute("SELECT * FROM students WHERE id = ?", (student_id,)).fetchone()


def current_term(conn: sqlite3.Connection) -> sqlite3.Row | None:
    today = date.today().isoformat()
    return conn.execute(
        "SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1", (today,)
    ).fetchone()


def term_week(conn: sqlite3.Connection, term: str | None = None, on: date | None = None) -> tuple[str | None, int]:
    """返回 (学期, 当前第几周)。"""
    on = on or date.today()
    if term:
        row = conn.execute("SELECT * FROM terms WHERE term = ?", (term,)).fetchone()
    else:
        row = conn.execute(
            "SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1",
            (on.isoformat(),),
        ).fetchone()
    if not row:
        return (term, 1)
    start = date.fromisoformat(row["start_date"])
    return (row["term"], week_of_date(start, on))


# ---------------------------------------------------------------- 课表
def sessions_in_week(conn: sqlite3.Connection, student_id: int, term: str, week: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        """SELECT s.*, c.name AS course_name, c.teacher, c.credits, c.category, c.module
           FROM sessions s JOIN courses c ON c.id = s.course_id
           WHERE c.student_id = ? AND c.term = ?""",
        (student_id, term),
    ).fetchall()
    out = []
    for r in rows:
        if week in parse_weeks(r["weeks"]):
            out.append({
                "session_id": r["id"],
                "course": r["course_name"],
                "teacher": r["teacher"],
                "credits": r["credits"],
                "category": r["category"],
                "module": r["module"],
                "weekday": r["weekday"],
                "weekday_cn": weekday_cn(r["weekday"]),
                "period_start": r["period_start"],
                "period_end": r["period_end"],
                "room": r["room"],
                "campus": r["campus"],
                "weeks": r["weeks"],
            })
    out.sort(key=lambda x: (x["weekday"], x["period_start"]))
    return out


def sessions_on_date(conn: sqlite3.Connection, student_id: int, on: date) -> list[dict[str, Any]]:
    term, week = term_week(conn, on=on)
    if not term:
        return []
    weekday = on.isoweekday()
    return [s for s in sessions_in_week(conn, student_id, term, week) if s["weekday"] == weekday]


def next_weekday_date(on: date, weekday: int, next_week: bool = False) -> date:
    monday = on - timedelta(days=on.weekday())
    if next_week:
        monday += timedelta(days=7)
    return monday + timedelta(days=weekday - 1)


# ---------------------------------------------------------------- 成绩
def all_grades(conn: sqlite3.Connection, student_id: int) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT * FROM grades WHERE student_id = ? ORDER BY term, id", (student_id,)
    ).fetchall()


def latest_effective_grades(rows: list[sqlite3.Row]) -> list[sqlite3.Row]:
    """同一门课多条记录（补考/重修）时，取最后一次「已出分」的记录作为当前状态。

    未出分的在修/重修记录不覆盖历史已出分成绩，避免显示成“未出分”。
    """
    latest: dict[str, sqlite3.Row] = {}
    for r in rows:
        if r["score"] is None and not (r["score_text"] or "").strip():
            continue
        latest[r["name"]] = r
    return list(latest.values())


def gpa_summary(conn: sqlite3.Connection, student_id: int) -> dict[str, Any]:
    rows = latest_effective_grades(all_grades(conn, student_id))
    total_w = 0.0
    total_p = 0.0
    by_term: dict[str, dict[str, float]] = {}
    for r in rows:
        g = r["gpa"]
        if g is None:
            g = _score_to_gpa(r["score"])
        if g is None or r["exam_type"] == "考查":
            continue
        w = float(r["credits"] or 0)
        total_w += w
        total_p += w * float(g)
        t = by_term.setdefault(r["term"], {"credits": 0.0, "points": 0.0})
        t["credits"] += w
        t["points"] += w * float(g)
    terms = [
        {"term": k, "gpa": round(v["points"] / v["credits"], 2) if v["credits"] else None,
         "credits": round(v["credits"], 1)}
        for k, v in sorted(by_term.items())
    ]
    facts = official_facts(conn, student_id)
    off_gpa = float(facts["official_gpa"]) if facts.get("official_gpa") else None
    return {
        "gpa": round(total_p / total_w, 2) if total_w else None,
        "official_gpa": off_gpa,
        "graded_credits": round(total_w, 1),
        "by_term": terms,
        "scale": ("官方全程 GPA 取自教务「学生学业情况」，绩点分 " + "来自成绩表；下方估算值为去掉重复修读记录后按学分加权的估算，与学校口径可能不同。"
                  if off_gpa is not None else "教务系统绩点口径（以系统显示为准）"),
    }


def failed_courses(conn: sqlite3.Connection, student_id: int) -> list[dict[str, Any]]:
    rows = all_grades(conn, student_id)
    latest = {r["name"]: r for r in rows}
    out = []
    for name, r in latest.items():
        if not r["is_passed"]:
            # 各次考试的成绩轨迹（初考 50 → 补考 0），比只显示 0 分更有用
            attempts = []
            for x in sorted(rows, key=lambda x: (x["term"], x["id"])):
                if x["name"] == name:
                    att = ("正常考试" if x["exam_type"] == "初修" else x["exam_type"])
                    if x["score"] is not None:
                        sc = f"{x['score']:g}"
                    else:
                        sc = x["score_text"] or "未出分"
                    attempts.append(f"{att} {sc}")
            out.append({"name": name, "term": r["term"], "credits": r["credits"],
                        "score": r["score"], "score_text": r["score_text"],
                        "attempts": "；".join(attempts) if attempts else None})
    return out


def grade_rows(conn: sqlite3.Connection, student_id: int) -> list[dict[str, Any]]:
    return [dict(r) for r in all_grades(conn, student_id)]


# ---------------------------------------------------------------- 学分 / 毕业审核
def _passed_rows(rows: list[sqlite3.Row]) -> list[sqlite3.Row]:
    return [r for r in latest_effective_grades(rows) if r["is_passed"]]


def _sum_by_module(rows, mod_key: str = "module", cr_key: str = "credits") -> dict[str, float]:
    """按模块累加学分：先原样累加，最后再统一保留 2 位小数。

    注意不能每加一门就 round(..., 1)：0.25 学分的《形势与政策》会被反复四舍五入，
    导致 6 门 0.25 累成 1.2 而不是 1.5。
    """
    acc: dict[str, float] = {}
    for r in rows:
        mod = r[mod_key] or "未分类"
        acc[mod] = acc.get(mod, 0.0) + float(r[cr_key] or 0)
    return {k: round(v, 2) for k, v in acc.items()}


def has_plan_courses(conn: sqlite3.Connection, student_id: int) -> bool:
    if not conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'").fetchone():
        return False
    return conn.execute(
        "SELECT 1 FROM plan_courses WHERE student_id = ? LIMIT 1", (student_id,)
    ).fetchone() is not None


def official_facts(conn: sqlite3.Connection, student_id: int) -> dict[str, str]:
    if not conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='student_facts'").fetchone():
        return {}
    return {
        r["key"]: r["value"]
        for r in conn.execute("SELECT key, value FROM student_facts WHERE student_id = ?", (student_id,))
    }


def credits_by_module(conn: sqlite3.Connection, student_id: int) -> dict[str, float]:
    """按模块统计已通过学分（同一门课取最终有效记录，不重复计）。

    有教务「学生学业情况」明细时，以它的修读状态为准（与学校「获得学分」口径一致，
    也能正确处理“其他课程”不计入模块学分的情况）。
    """
    if has_plan_courses(conn, student_id):
        rows = conn.execute(
            "SELECT module, credits FROM plan_courses WHERE student_id = ? AND status = '已修'",
            (student_id,)).fetchall()
        return _sum_by_module(rows)
    return _sum_by_module(_passed_rows(all_grades(conn, student_id)))


def in_progress_credits(conn: sqlite3.Connection, student_id: int, term: str | None = None) -> dict[str, float]:
    """本学期在修学分（按模块）。有学业情况明细时优先取「在修」状态。"""
    if has_plan_courses(conn, student_id):
        rows = conn.execute(
            "SELECT module, credits FROM plan_courses WHERE student_id = ? AND status = '在修'",
            (student_id,)).fetchall()
        return _sum_by_module(rows)
    term = term or (current_term(conn) or {"term": None})["term"]
    if not term:
        return {}
    rows = conn.execute(
        "SELECT module, credits FROM courses WHERE student_id = ? AND term = ?", (student_id, term)
    ).fetchall()
    return _sum_by_module(rows)


def graduation_check(conn: sqlite3.Connection, student_id: int) -> dict[str, Any]:
    st = student_row(conn, student_id)
    if not st:
        return {"error": "没有学生记录"}
    reqs = conn.execute(
        "SELECT * FROM grad_requirements WHERE grade = ? AND major = ? ORDER BY id",
        (st["grade"], st["major"]),
    ).fetchall()
    passed = credits_by_module(conn, student_id)
    inprog = in_progress_credits(conn, student_id)

    modules = []
    total_req = total_passed = total_inprog = 0.0
    official_earned_total = 0.0
    official_missing_total = 0.0
    for r in reqs:
        mod = r["module"]
        req = float(r["required_credits"])
        p = float(passed.get(mod, 0.0))
        ip = float(inprog.get(mod, 0.0))
        gap = round(max(0.0, req - p), 2)
        projected = round(p + ip, 2)
        status = "met" if gap <= 0.005 else ("projected" if projected >= req - 0.005 else "gap")
        facts = official_facts(conn, student_id)
        off_e = facts.get(f"official_earned:{mod}")
        off_e_f = float(off_e) if off_e is not None else None
        off_missing = round(max(0.0, req - off_e_f), 2) if off_e_f is not None else None
        if off_e_f is not None:
            official_earned_total += off_e_f
            official_missing_total += off_missing
        modules.append({
            "module": mod, "required": round(req, 2), "passed": round(p, 2),
            "in_progress": round(ip, 2), "gap": gap,
            "projected": projected, "status": status,
            "official_earned": off_e_f, "official_missing": off_missing,
            "matches_official": (off_e_f is None or abs(off_e_f - p) < 0.01),
            "note": r["note"],
        })
        total_req += req
        total_passed += p
        total_inprog += ip

    is_demo_plan = bool(reqs[0]["is_demo"]) if reqs else False
    facts = official_facts(conn, student_id)
    other_passed = round(float(passed.get("其他课程", 0.0)), 2)

    other_courses = []
    if conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'").fetchone():
        other_courses = [dict(r) for r in conn.execute(
            "SELECT name, credits, score FROM plan_courses WHERE student_id = ?"
            " AND module = '其他课程' AND status = '已修' ORDER BY name", (student_id,)).fetchall()]

    # 修读明细：未修 / 未过 / 在修（来自教务「学生学业情况查询」）
    todos = []
    if conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='plan_courses'").fetchone():
        order = {"未过": 0, "在修": 1, "未修": 2}
        rows = conn.execute(
            "SELECT module, name, credits, status, score, suggested_year FROM plan_courses"
            " WHERE student_id = ? AND status IN ('未修','未过','在修')", (student_id,)).fetchall()
        todos = [dict(r) for r in rows]
        todos.sort(key=lambda x: (order.get(x["status"], 9),
                                  1 if "选修" in (x["module"] or "") else 0,
                                  x["suggested_year"] or ""))

    official_block = None
    if facts.get("official_gpa") or official_earned_total:
        # 差额提示：简单相减（总要求-总获得）与按模块逐项缺口之和的差异，来自超修模块不可抵扣
        official_block = {
            "gpa": float(facts["official_gpa"]) if facts.get("official_gpa") else None,
            "plan_courses_total": facts.get("plan_courses_total"),
            "plan_courses_passed": facts.get("plan_courses_passed"),
            "plan_courses_failed": facts.get("plan_courses_failed"),
            "plan_courses_untaken": facts.get("plan_courses_untaken"),
            "plan_courses_doing": facts.get("plan_courses_doing"),
            "outside_plan_passed": facts.get("outside_plan_passed"),
            "earned_in_plan": round(official_earned_total, 2) if official_earned_total else round(total_passed, 2),
            "missing_by_module_sum": round(official_missing_total, 2) if official_missing_total else round(sum(m["gap"] for m in modules), 2),
            "net_diff": round(total_req - official_earned_total, 2) if official_earned_total else round(total_req - total_passed, 2),
            "stat_time": facts.get("xsxy_stat_time"),
        }

    return {
        "major": st["major"], "grade": st["grade"],
        "is_demo_plan": is_demo_plan,
        "has_plan": bool(reqs),
        "modules": modules,
        "total_required": round(total_req, 2),
        "total_passed": round(total_passed, 2),
        "total_gap": round(sum(m["gap"] for m in modules), 2),
        "total_in_progress": round(sum(inprog.values()), 2),
        "other_passed": other_passed,
        "other_courses": other_courses,
        "official": official_block,
        "plan_todos": todos,
        "note": ("演示培养方案，非学校官方数据；学分以教务处审核为准。" if is_demo_plan
                 else "培养要求与修读状态来自教务「教学执行计划 / 学生学业情况」；"
                      "「未获得学分」按模块逐项计算——选修课超修的学分不能抵扣必修模块缺口；"
                      "其他课程（计划外）单独列出，是否可抵模块要求以学院认定为准。最终以教务处毕业审核为准。"),
    }


# ---------------------------------------------------------------- DDL / 考试
def ddl_list(conn: sqlite3.Connection, student_id: int, include_done: bool = False,
             now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or datetime.now()
    rows = conn.execute(
        "SELECT * FROM ddl_items WHERE student_id = ?" + ("" if include_done else " AND status = 'open'")
        + " ORDER BY due_at", (student_id,)
    ).fetchall()
    out = []
    for r in rows:
        due = datetime.fromisoformat(r["due_at"])
        hours = (due - now).total_seconds() / 3600
        if r["status"] == "done":
            level = "done"
        elif hours < 0:
            level = "overdue"
        elif hours < 24:
            level = "urgent"
        elif hours < 72:
            level = "soon"
        else:
            level = "normal"
        out.append({
            **dict(r), "hours_left": round(hours, 1), "level": level,
            "due_label": due.strftime("%m月%d日 %H:%M"),
        })
    return out


def exams_upcoming(conn: sqlite3.Connection, student_id: int, now: datetime | None = None) -> list[dict[str, Any]]:
    now = now or datetime.now()
    rows = conn.execute(
        "SELECT * FROM exams WHERE student_id = ? ORDER BY exam_at", (student_id,)
    ).fetchall()
    out = []
    for r in rows:
        try:
            dt = datetime.fromisoformat(r["exam_at"])
        except Exception:
            continue
        if dt < now - timedelta(hours=3):
            continue
        days = (dt.date() - now.date()).days
        out.append({**dict(r), "days_left": days,
                    "date_label": dt.strftime("%m月%d日 %H:%M")})
    return out


def today_overview(conn: sqlite3.Connection, student_id: int, on: date | None = None) -> dict[str, Any]:
    on = on or date.today()
    st = student_row(conn, student_id)
    if not st:
        return {"error": "no student"}
    term, week = term_week(conn, on=on)
    todays = sessions_on_date(conn, student_id, on) if term else []
    # 明天
    tomorrow = on + timedelta(days=1)
    tomorrow_sessions = sessions_on_date(conn, student_id, tomorrow) if term else []
    ddls = ddl_list(conn, student_id)[:4]
    exams = exams_upcoming(conn, student_id)[:3]
    grad = graduation_check(conn, student_id)

    return {
        "student": {"name": st["name"], "major": st["major"], "grade": st["grade"],
                    "college": st["college"], "is_demo": bool(st["is_demo"])},
        "date": on.isoformat(), "weekday_cn": weekday_cn(on.isoweekday()),
        "term": term, "week": week,
        "today_courses": todays,
        "tomorrow_courses": tomorrow_sessions,
        "ddl": ddls,
        "exams": exams,
        "progress": grad if grad.get("has_plan") else None,
    }
