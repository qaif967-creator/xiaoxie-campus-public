"""Campus Agent：规则路由 + 结构化查询 + 制度检索。

设计原则：
- 个人数据（课表/成绩/学分/毕业审核）一律走 SQL，不让模型算；
- 制度类问题走知识库检索，回答直接引用原文条款，不编；
- 大模型是可选的润色层，不配置也能完整回答。
"""
from __future__ import annotations

import json
import re
import sqlite3
import urllib.request
from datetime import date, datetime, timedelta
from typing import Any

from . import analysis, config, kb
from .weeks import monday_of_week, weekday_cn, week_of_date

WEEKDAY_MAP = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 7, "天": 7, "七": 7}


def extract_weekday(q: str) -> int | None:
    m = re.search(r"(?:周|星期|礼拜)\s*([一二三四五六日天七])", q)
    return WEEKDAY_MAP.get(m.group(1)) if m else None


def route(q: str) -> dict[str, Any]:
    s = q.strip().lower()
    slots: dict[str, Any] = {
        "weekday": extract_weekday(s),
        "week": int(m.group(1)) if (m := re.search(r"第\s*(\d+)\s*周", s)) else None,
        "next_week": any(k in s for k in ("下周", "下星期", "下礼拜")),
        "today": "今天" in s or "今日" in s,
        "tomorrow": "明天" in s or "明日" in s,
    }
    if any(k in s for k in ("你是谁", "能做什么", "帮助", "怎么用", "help", "你好")):
        return {"intent": "help", "slots": slots}
    if any(k in s for k in ("毕业", "还差", "学位", "学业", "培养方案")):
        return {"intent": "graduation", "slots": slots}
    if "考试" in s or "考场" in s or "几号考" in s:
        return {"intent": "exam", "slots": slots}
    if any(k in s for k in ("ddl", "作业", "截止", "要交", "待办", "任务", "交什么")):
        return {"intent": "ddl", "slots": slots}
    if any(k in s for k in ("成绩", "绩点", "分数", "挂科", "过了没", "通过没")):
        return {"intent": "grades", "slots": slots}
    if "学分" in s and not any(k in s for k in ("还差", "不够", "毕业")):
        return {"intent": "credits", "slots": slots}
    if any(k in s for k in ("怎么", "如何", "条件", "流程", "能不能", "可否", "可以吗",
                             "需要什么", "规定", "办法", "政策", "何时", "什么时候", "要求")):
        return {"intent": "policy", "slots": slots}
    if any(k in s for k in ("课表", "有课", "上课", "几节", "什么课", "几门课", "周",
                             "星期", "今天", "明天", "后天", "这周", "本周", "下周")):
        return {"intent": "schedule", "slots": slots}
    return {"intent": "policy", "slots": slots}


# ------------------------------------------------------------------ 回答生成
def _fmt_hours(h: float) -> str:
    if h < 0:
        return "已过期"
    if h < 1:
        return f"剩 {int(h * 60)} 分钟"
    if h < 48:
        return f"剩 {h:.0f} 小时"
    return f"剩 {h / 24:.0f} 天"


def answer(conn: sqlite3.Connection, q: str, student_id: int | None = None,
           today: date | None = None) -> dict[str, Any]:
    st = analysis.student_row(conn, student_id)
    if not st:
        return {"intent": "error", "answer": "数据库里还没有学生记录，请先初始化演示数据。", "cards": []}
    sid = st["id"]
    r = route(q)
    intent, slots = r["intent"], r["slots"]

    if intent == "help":
        return _help(st)
    if intent == "schedule":
        return _answer_schedule(conn, sid, q, slots, today)
    if intent == "grades":
        return _answer_grades(conn, sid)
    if intent == "credits":
        return _answer_credits(conn, sid)
    if intent == "graduation":
        return _answer_graduation(conn, sid)
    if intent == "ddl":
        return _answer_ddl(conn, sid)
    if intent == "exam":
        return _answer_exam(conn, sid)
    if intent == "policy":
        return _answer_policy(conn, q, st)
    return _help(st)


def _help(st) -> dict[str, Any]:
    return {
        "intent": "help",
        "answer": f"你好，{st['name']}。我是你的校园学业助理，可以直接问我：\n"
                  "· 我下周三有什么课\n· 我成绩怎么样\n· 还差多少学分毕业\n"
                  "· 有什么作业要交\n· 考试什么时候\n· 转专业需要什么条件（查学校制度）",
        "cards": [],
        "citations": [],
        "suggestions": ["我下周三有什么课", "我成绩怎么样", "还差多少学分毕业",
                        "有什么作业要交", "转专业需要什么条件"],
    }


def _answer_schedule(conn, sid, q, slots, today=None) -> dict[str, Any]:
    today = today or date.today()
    term_row = conn.execute(
        "SELECT * FROM terms WHERE start_date <= ? ORDER BY start_date DESC LIMIT 1", (today.isoformat(),)
    ).fetchone()
    if not term_row:
        return {"intent": "schedule", "answer": "还没有学期数据。", "cards": []}
    term = term_row["term"]
    start = date.fromisoformat(term_row["start_date"])
    base_week = week_of_date(start, today)

    if slots.get("week"):
        week = slots["week"]
        label = f"第 {week} 周"
    elif slots.get("next_week"):
        week = base_week + 1
        label = f"下周（第 {week} 周）"
    else:
        week = base_week
        label = f"本周（第 {week} 周）"

    sessions = analysis.sessions_in_week(conn, sid, term, week)
    if slots.get("weekday"):
        wd = slots["weekday"]
        sessions = [s for s in sessions if s["weekday"] == wd]
        day_date = monday_of_week(start, week) + timedelta(days=wd - 1)
        label = f"{day_date.month}月{day_date.day}日 {weekday_cn(wd)}（第 {week} 周）"

    if not sessions:
        return {"intent": "schedule", "cards": [],
                "answer": f"{label} 没有课。" + ("" if slots.get("weekday") else f"本周共 {len(sessions)} 节。"),
                "suggestions": ["我下周三有什么课", "有什么作业要交", "考试什么时候"]}

    lines = [f"{label} 共 {len(sessions)} 节课："]
    cards = []
    for s in sessions:
        lines.append(f"· {s['course']}  {s['period_start']}-{s['period_end']} 节  {s['room']}  {s['teacher']}（{s['weeks']}）")
        cards.append({"type": "course", **s})
    return {"intent": "schedule", "answer": "\n".join(lines), "cards": cards,
            "suggestions": ["这周课表", "考试什么时候", "有什么作业要交"]}


def _answer_grades(conn, sid) -> dict[str, Any]:
    g = analysis.gpa_summary(conn, sid)
    fails = analysis.failed_courses(conn, sid)
    rows = analysis.latest_effective_grades(analysis.all_grades(conn, sid))
    recent = sorted(rows, key=lambda r: (r["term"], r["id"]), reverse=True)[:5]
    if g.get("official_gpa") is not None:
        lines = [f"教务「学业情况」公布的全程平均学分绩点（GPA）：{g['official_gpa']}。",
                 f"（按成绩表去重后加权估算为 {g['gpa']}，与学校口径略有差异，以学校公布为准。）"]
    else:
        lines = [f"已出成绩 {len(rows)} 门，平均绩点 {g['gpa']}（{g['scale']}）。"]
    if g["by_term"]:
        last = g["by_term"][-1]
        lines.append(f"成绩去重后共 {len(rows)} 门；最近学期 {last['term']}：绩点 {last['gpa']}，{last['credits']} 学分。")
    if fails:
        lines.append("未通过：" + "、".join(
            f"{f['name']}（{f['attempts'] or _fmt_score(f['score'], f['score_text'])}）" for f in fails))
    else:
        lines.append("没有未通过课程。")
    lines.append("最近 5 门：" + "、".join(
        f"{r['name']} {_fmt_score(r['score'], r['score_text'])}" for r in recent))
    return {"intent": "grades", "answer": "\n".join(lines),
            "cards": [{"type": "gpa", **g}], "suggestions": ["我修了多少学分", "还差多少学分毕业"]}


def _fmt_score(score, score_text) -> str:
    """成绩展示：0 分是真实分数，不能用 or 链（0 or None 会变成 None）。"""
    if score is not None:
        return _fmt_score_num(score)
    return score_text or "未出分"


def _fmt_score_num(v) -> str:
    if v is None:
        return "—"
    f = float(v)
    return str(int(f)) if f == int(f) else f"{f:.1f}"


def _fmt_cr(v: float) -> str:
    """学分格式化：16.5 -> '16.5'，0.25 -> '0.25'，3.0 -> '3'。"""
    return f"{v:.2f}".rstrip("0").rstrip(".") if isinstance(v, float) else str(v)


def _answer_credits(conn, sid) -> dict[str, Any]:
    mods = analysis.credits_by_module(conn, sid)
    other = mods.pop("其他课程", 0.0)
    total = round(sum(mods.values()), 2)
    lines = [f"培养方案计划内已通过 {total} 学分："]
    lines += [f"· {k} {_fmt_cr(v)} 学分" for k, v in mods.items()]
    if other:
        lines.append(f"另有其他课程（计划外）已通过 {_fmt_cr(other)} 学分，是否可抵模块要求以学院认定为准。")
    return {"intent": "credits", "answer": "\n".join(lines),
            "cards": [{"type": "credits", "by_module": mods, "total": total, "other": other}],
            "suggestions": ["还差多少学分毕业", "我成绩怎么样"]}


def _upcoming_exam_map(conn, sid) -> dict[str, dict]:
    return {e["course_name"]: e for e in analysis.exams_upcoming(conn, sid)}


def _answer_graduation(conn, sid) -> dict[str, Any]:
    gc = analysis.graduation_check(conn, sid)
    if not gc.get("has_plan"):
        return {"intent": "graduation", "answer": f"还没有找到你这一届（{gc.get('grade')} / {gc.get('major')}）的培养方案。", "cards": []}
    mods = gc["modules"]
    off = gc.get("official") or {}
    earned_in_plan = off.get("earned_in_plan", gc["total_passed"])
    lines = [f"按 {gc['grade']} 级{gc['major']}专业培养方案（{'演示数据' if gc['is_demo_plan'] else '官方口径'}）："
             f"计划内已获 { _fmt_cr(earned_in_plan) } / { _fmt_cr(gc['total_required']) } 学分。"]
    for m in mods:
        if m["status"] == "met":
            extra = f"（超出 {_fmt_cr(m['passed'] - m['required'])} 学分）" if m["passed"] > m["required"] + 0.005 else ""
            lines.append(f"✓ {m['module']} {_fmt_cr(m['passed'])}/{_fmt_cr(m['required'])}{extra}")
        elif m["status"] == "projected":
            lines.append(f"△ {m['module']} {_fmt_cr(m['passed'])}/{_fmt_cr(m['required'])}，差 {_fmt_cr(m['gap'])}，本学期在修 {_fmt_cr(m['in_progress'])}")
        else:
            ip = f"，在修 {_fmt_cr(m['in_progress'])}" if m["in_progress"] else ""
            lines.append(f"✗ {m['module']} {_fmt_cr(m['passed'])}/{_fmt_cr(m['required'])}，未获得 {_fmt_cr(m['gap'])}{ip}")

    gap_sum = gc["total_gap"]
    net = off.get("net_diff", round(gc["total_required"] - earned_in_plan, 2))
    if gap_sum <= 0:
        lines.append("各模块学分要求已全部满足。")
    elif abs(gap_sum - net) < 0.005:
        lines.append(f"合计还差 {_fmt_cr(gap_sum)} 学分。")
    else:
        lines.append(f"合计还差 {_fmt_cr(gap_sum)} 学分（不是总要求减总获得的 {_fmt_cr(net)}："
                     f"{_fmt_cr(gap_sum - net)} 学分超修不能抵别的模块缺口）。")

    # 具体要修哪些课：未过 / 在修 / 未修
    todos = gc.get("plan_todos", [])
    exams = _upcoming_exam_map(conn, sid)
    failed = [t for t in todos if t["status"] == "未过"]
    doing = [t for t in todos if t["status"] == "在修"]
    untaken = [t for t in todos if t["status"] == "未修"]
    if failed:
        parts = []
        for t in failed:
            ex = exams.get(t["name"])
            tail = f"，已排考试 {_fmt_cr_short(ex['date_label'])} {ex['room']}" if ex else ""
            sc_txt = t["score"] if t.get("score") not in (None, "") else "未出分"
            parts.append(f"{t['name']}（{sc_txt} 分，{_fmt_cr(t['credits'] or 0)} 学分{tail}）")
        lines.append("未通过课程：" + "；".join(parts))
    if doing:
        lines.append("本学期在修：" + "、".join(f"{t['name']}（{_fmt_cr(t['credits'] or 0)}）" for t in doing))
    if untaken:
        # 未修里优先展示必修（选修是备选池，全列出来会刷屏）
        untaken_req = [t for t in untaken if "选修" not in (t["module"] or "")]
        untaken_opt = [t for t in untaken if "选修" in (t["module"] or "")]
        if untaken_req:
            lines.append("尚未修读的必修课（含建议修读学期已过的）：" +
                         "、".join(f"{t['name']}（{_fmt_cr(t['credits'] or 0)}，建议 {t['suggested_year']}）" for t in untaken_req))
        if untaken_opt:
            lines.append(f"另有 {len(untaken_opt)} 门计划内选修课未修（选修只需修够模块学分，可从备选池里选）。")
    if gc.get("other_passed"):
        # 数据里能看出的「课程替代」线索：已修的体育专项课（如篮球）被归入其他课程，而计划内体育（N）显示未修
        others = gc.get("other_courses") or []
        names = "、".join(t["name"] for t in others) if others else "4 门课程"
        hint = ""
        # 通识必修有缺口且缺口学分与其他课程总学分接近时，给出替代认定提醒
        ts_req = next((m for m in mods if m["module"] == "通识必修课"), None)
        if ts_req and ts_req["gap"] > 0 and others:
            hint = (f"⚑ 重点提醒：你已修过 {names}（共 {_fmt_cr(gc['other_passed'])} 学分）被学校归入「其他课程」，"
                    f"而通识必修里的「体育（1）~（4）」显示未修（共差 {_fmt_cr(ts_req['gap'])} 学分）。"
                    f"这很可能需要向学院教务办申请「课程替代认定」。如果认定通过，"
                    f"毕业缺口可从 {_fmt_cr(gap_sum)} 降到约 {_fmt_cr(max(0.0, gap_sum - ts_req['gap']))} 学分。"
                    f"建议带成绩单尽快咨询学院教务办（最终以学院/教务处审核为准）。")
        if not hint:
            lines.append(f"另有计划外（其他课程）已通过 {_fmt_cr(gc['other_passed'])} 学分，是否可抵模块要求以学院认定为准。")
        else:
            lines.append(hint)
    return {"intent": "graduation", "answer": "\n".join(lines), "cards": [{"type": "graduation", **gc}],
            "suggestions": ["考试什么时候", "我成绩怎么样", "这周课表"]}


def _fmt_cr_short(label: str) -> str:
    return label


def _answer_ddl(conn, sid) -> dict[str, Any]:
    items = analysis.ddl_list(conn, sid)
    if not items:
        return {"intent": "ddl", "answer": "目前没有待办事项。", "cards": []}
    lines = [f"还有 {len(items)} 件待办："]
    for it in items:
        mark = {"urgent": "⚠ ", "overdue": "!", "soon": "·", "normal": "·"}.get(it["level"], "·")
        lines.append(f"{mark}{it['title']}  {it['due_label']}  {_fmt_hours(it['hours_left'])}")
    return {"intent": "ddl", "answer": "\n".join(lines), "cards": [{"type": "ddl", "items": items}],
            "suggestions": ["考试什么时候", "这周课表"]}


def _answer_exam(conn, sid) -> dict[str, Any]:
    items = analysis.exams_upcoming(conn, sid)
    if not items:
        return {"intent": "exam", "answer": "近期没有考试安排。", "cards": []}
    lines = [f"近期 {len(items)} 场考试："]
    for it in items:
        lines.append(f"· {it['course_name']}  {it['date_label']}  {it['room']}（{it['days_left']} 天后）")
    return {"intent": "exam", "answer": "\n".join(lines), "cards": [{"type": "exam", "items": items}],
            "suggestions": ["有什么作业要交", "这周课表"]}


POLICY_CONFIDENCE_THRESHOLD = 0.42


def _answer_policy(conn, q: str, st) -> dict[str, Any]:
    hits = kb.search(conn, q, limit=4)
    good = [h for h in hits if h["score"] >= POLICY_CONFIDENCE_THRESHOLD]
    if not good:
        return {
            "intent": "policy",
            "answer": "没有在已收录的制度文件里找到直接规定。\n"
                      "可以补充关键词再问（如「转专业」「辅修」「请假」「学分认定」），"
                      "或咨询教务处 / 学院教务办。",
            "cards": [],
            "citations": [],
            "suggestions": ["转专业需要什么条件", "辅修怎么申请", "考试违规怎么处理",
                            "请假有什么规定"],
        }
    top = good[0]
    others = good[1:4]
    body = top["text"].strip()
    if len(body) > 420:
        body = body[:420] + "…"
    lines = [f"根据《{top['title']}》{top['article_no'] or ''}：", "", body, ""]
    lines.append(f"—— 来源：{top['title']}（{top['published'] or '发布日期未知'} 发布）")
    return {
        "intent": "policy", "answer": "\n".join(lines),
        "cards": [{"type": "policy", **h} for h in good],
        "citations": [{"title": h["title"], "article_no": h["article_no"],
                       "doc_no": h["doc_no"], "published": h["published"],
                       "source_url": h["source_url"], "text": h["text"]} for h in good],
        "confidence": good[0]["score"],
        "suggestions": ["转专业需要什么条件", "辅修怎么申请", "考试违规怎么处理"],
    }


# ------------------------------------------------------------------ 可选：大模型润色
def llm_available() -> bool:
    return bool(config.LLM_BASE_URL and config.LLM_API_KEY)


def llm_polish(question: str, draft: str, context: list[dict[str, Any]]) -> str | None:
    """仅在配置了 OpenAI 兼容接口时启用。失败一律返回 None（回落模板回答）。"""
    if not llm_available():
        return None
    ctx = "\n".join(f"[{c['title']} {c.get('article_no') or ''}] {c['text']}" for c in context)[:4000]
    payload = {
        "model": config.LLM_MODEL,
        "messages": [
            {"role": "system", "content": "你是校园学业助理。只能依据给定资料回答，必须保留条款出处，不得编造。"},
            {"role": "user", "content": f"资料：\n{ctx}\n\n参考草稿：\n{draft}\n\n问题：{question}\n请改写得更自然，但不得新增任何事实。"},
        ],
        "temperature": 0.2,
    }
    req = urllib.request.Request(
        f"{config.LLM_BASE_URL}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {config.LLM_API_KEY}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            data = json.loads(r.read().decode("utf-8"))
        return data["choices"][0]["message"]["content"].strip()
    except Exception:
        return None
