"""把从教学管理信息服务平台（njwxt.swupl.edu.cn）抓到的原始 JSON 导入本地库。

数据来源（data/raw/，由浏览器窗口 + CDP 只读取回）：
  grades_raw.json      学生成绩查询    （全部学年学期，80 条）
  xsxyqk_tables.json   学生学业情况查询（按模块的培养要求 + 修读明细）
  xsxyqk_text.txt      学生学业情况查询（汇总文字：要求学分/获得学分）
  kbcx_raw.json        个人课表查询    （列表视图）
  exams_raw.json       考试信息查询

用法：python tools/import_jwxt_raw.py
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import config, db  # noqa: E402

RAW = ROOT / "data" / "raw"
STUDENT_NO = "2023107023"
NAME = "廖运强"
COLLEGE = "经济学院"
MAJOR = "金融工程"
GRADE_YEAR = 2023
CAMPUS = "两江校区"

# 各学期第 1 周周一（只要当前学期精确即可，因为只有它参与“第几周”计算）
TERM_STARTS = {
    "2023-2024-1": "2023-09-04",
    "2023-2024-2": "2024-02-26",
    "2024-2025-1": "2024-09-02",
    "2024-2025-2": "2025-02-24",
    "2025-2026-1": "2025-09-01",
    "2025-2026-2": "2026-02-23",
    "2026-2027-1": "2026-08-31",   # 2026-12-27(周日) = 第 17 周，与门户显示一致
}
TERM_LABELS = {
    "2023-2024-1": "大一上", "2023-2024-2": "大一下", "2024-2025-1": "大二上",
    "2024-2025-2": "大二下", "2025-2026-1": "大三上", "2025-2026-2": "大三下",
    "2026-2027-1": "大四上",
}


def load(name):
    return json.loads((RAW / name).read_text(encoding="utf-8"))


def fnum(s):
    s = (s or "").replace(",", "").strip()
    try:
        return float(s)
    except Exception:
        return None


# ---------------------------------------------------------------- 成绩
def parse_grades():
    rows = load("grades_raw.json")
    out = []
    for g in rows:
        if not re.match(r"^\d{4}-\d{4}$", g.get("year", "")):
            continue
        score_txt = (g.get("score") or "").strip()
        score_num = fnum(score_txt)
        if score_num is None:
            score_text = score_txt or None
            passed = score_txt in ("优秀", "良好", "中等", "及格", "合格", "通过")
        else:
            score_text = None
            passed = score_num >= 60
        out.append({
            "term": f"{g['year']}-{g['xq']}",
            "code": g.get("code") or "",
            "name": g["name"].strip(),
            "credits": fnum(g.get("credits")) or 0.0,
            "module": (g.get("kind") or "").strip(),
            "score": score_num, "score_text": score_text,
            "gpa": fnum(g.get("gpa")),
            "is_passed": 1 if passed else 0,
            "exam_type": (g.get("exam_type") or "正常考试").strip(),
        })
    return out


# ---------------------------------------------------------------- 培养要求
def parse_requirements():
    """从学业情况查询的文字汇总里解析 7 个模块的要求学分。"""
    text = (RAW / "xsxyqk_text.txt").read_text(encoding="utf-8")
    blocks = re.split(r"\n\s*\n", text.replace("\r", ""))
    out = []
    pat = re.compile(r"^(\S+?课)\s+要求学分\s*:\s*([\d.]+)\s+获得学分\s*:\s*([\d.]+)\s+未获得学分\s*:\s*([\d.]+)")
    pat_cnt = re.compile(r"要求门次\s*:\s*(\d+)\s+到达要求\s*:\s*(\d+)\s+未达到要求\s*:\s*(\d+)")
    pat_pas = re.compile(r"共（(\d+)）门\s*通过（(\d+)）门")
    for b in blocks:
        m = pat.search(" ".join(b.split()))
        if not m:
            continue
        name = m.group(1)
        note_parts = []
        mc = pat_cnt.search(b)
        if mc:
            note_parts.append(f"要求门次 {mc.group(1)}，到达 {mc.group(2)}，未达到 {mc.group(3)}")
        mp = pat_pas.search(b)
        if mp:
            note_parts.append(f"共 {mp.group(1)} 门，通过 {mp.group(2)} 门")
        out.append({"module": name, "required": float(m.group(2)),
                    "earned": float(m.group(3)), "missing": float(m.group(4)),
                    "note": "；".join(note_parts) or None})
    return out


def parse_official_summary():
    """学业情况页顶部的官方汇总：全程 GPA、计划内课程门次统计。"""
    text = (RAW / "xsxyqk_text.txt").read_text(encoding="utf-8")
    flat = " ".join(text.replace("\r", "").replace("\xa0", " ").split())
    facts = {}
    m = re.search(r"全程平均学分绩点（GPA）[:：]\s*([\d.]+)", flat)
    if m:
        facts["official_gpa"] = m.group(1)
    m = re.search(
        r"计划总课程\s*(\d+)\s*门\s*通过\s*(\d+)\s*门，未通过\s*(\d+)\s*门\s*[;；]\s*未修\s*(\d+)\s*门\s*[;；]\s*在读\s*(\d+)\s*门",
        flat)
    if m:
        facts["plan_courses_total"] = m.group(1)
        facts["plan_courses_passed"] = m.group(2)
        facts["plan_courses_failed"] = m.group(3)
        facts["plan_courses_untaken"] = m.group(4)
        facts["plan_courses_doing"] = m.group(5)
    m = re.search(r"计划外[:：]\s*通过\s*(\d+)\s*门", flat)
    if m:
        facts["outside_plan_passed"] = m.group(1)
    m = re.search(r"统计时间\s*([\d\-:\s]+?)\s*之前有效", text.replace("\xa0", " "))
    if m:
        facts["xsxy_stat_time"] = m.group(1).strip()
    return facts


# 学业情况页 8 张表的固定顺序（与页面上模块标题顺序一一对应，最后一张是“其他课程”）
SECTION_MODULES = [
    "思想政治理论课", "通识必修课", "实践必修课", "专业必修课",
    "专业选修课", "实践选修课", "通识选修课", "其他课程",
]


# ---------------------------------------------------------------- 修读明细
def parse_plan_courses():
    tabs = load("xsxyqk_tables.json")
    out = []
    for t in tabs:
        section = SECTION_MODULES[t["i"]] if t["i"] < len(SECTION_MODULES) else None
        rows = t["rows"]
        hi = None
        for i, r in enumerate(rows):
            if r and r[0] == "修读状态":
                hi = i
                break
        if hi is None:
            continue
        head = rows[hi]

        def idx(name, default=None):
            for i, h in enumerate(head):
                if h == name:
                    return i
            return default

        i_name, i_code, i_kind = idx("课程名称", 5), idx("课程号", 3), idx("课程性质", 7)
        i_cr, i_gpa = idx("学分", 8), idx("绩点", 11)
        i_score = idx("成绩", 12)
        i_year = idx("建议修读学年", 15)
        i_term = 16 if len(head) > 16 else None

        for r in rows[hi + 1:]:
            if not r or len(r) <= i_kind or not (r[i_name] or "").strip():
                continue
            status = (r[0] or "").strip()
            if not status or status == "修读状态":
                continue
            sug = ""
            if i_year is not None and len(r) > i_year and r[i_year]:
                sug = r[i_year]
                if i_term is not None and len(r) > i_term and r[i_term]:
                    sug += "-" + r[i_term] if "-" in sug else "-" + r[i_term]
            # 归属模块以所在分区（表顺序）为准，而不是“课程性质”列：
            # “其他课程”里的篮球等体育课课程性质写的是“通识必修课”，但学校不计入通识必修学分。
            out.append({
                "module": section or r[i_kind].strip(),
                "kind_declared": r[i_kind].strip(),
                "code": (r[i_code] or "").strip() if i_code is not None else "",
                "name": r[i_name].strip(),
                "credits": fnum(r[i_cr]) if i_cr is not None else None,
                "status": status,
                "score": (r[i_score] or "").strip() if i_score is not None and len(r) > i_score else "",
                "gpa": (r[i_gpa] or "").strip() if i_gpa is not None and len(r) > i_gpa else "",
                "suggested_year": sug or None,
            })
    return out


# ---------------------------------------------------------------- 课表（当前学期）
def parse_kbcx():
    rows = load("kbcx_raw.json")
    weekday = 0
    out = []
    for r in rows:
        if len(r) == 1 and r[0].startswith("星期"):
            weekday = "一二三四五六日".index(r[0][-1]) + 1 if r[0][-1] in "一二三四五六日" else 0
            continue
        if len(r) == 2 and weekday:
            period = r[0].strip()          # "3-4"
            info = r[1]
            name = info.split("★")[0].strip()
            if name.startswith("【调】"):
                name = name[3:]
            def grab(pat):
                m = re.search(pat, info)
                return m.group(1).strip() if m else ""
            out.append({
                "weekday": weekday,
                "period_start": int(period.split("-")[0]),
                "period_end": int(period.split("-")[-1]),
                "name": name,
                "weeks_raw": grab(r"周数：(.+?)周"),
                "campus": grab(r"校区[:：]\s*(.+?)(?=上课地点|$)"),
                "room": grab(r"上课地点：(.+?)(?=教师|$)"),
                "teacher": grab(r"教师：(.+?)(?=教学班|$)"),
                "credits": fnum(grab(r"学分：([\d.]+)")),
            })
    return out


# ---------------------------------------------------------------- 考试
def parse_exams():
    rows = load("exams_raw.json")
    out = []
    for r in rows:
        if len(r) < 10 or not re.match(r"^\d{4}-\d{4}$", (r[1] or "")):
            continue
        m = re.match(r"(\d{4}-\d{2}-\d{2})\((\d{2}:\d{2})", r[4])
        if not m:
            continue
        out.append({
            "course": r[3].strip(),
            "exam_at": f"{m.group(1)}T{m.group(2)}",
            "room": (r[5] or "").strip(),
            "campus": (r[6] or "").strip(),
            "retake": (r[8] or "").strip() == "是",
            "title": (r[9] or "").strip(),
        })
    return out


def main() -> int:
    config.ensure_dirs()
    conn = db.connect()
    db.init_db(conn)

    # 清掉旧的演示学生（级联删除其成绩/课程/DDL/考试/来源/修读明细）
    conn.execute("DELETE FROM students WHERE is_demo = 1 OR student_no = ?", (STUDENT_NO,))

    cur = conn.execute(
        """INSERT INTO students(student_no,name,college,major,grade,class_name,campus,
                               enroll_year,expected_grad_year,is_demo)
           VALUES (?,?,?,?,?,?,?,?,?,0)""",
        (STUDENT_NO, NAME, COLLEGE, MAJOR, GRADE_YEAR, f"{MAJOR}{GRADE_YEAR}", CAMPUS,
         GRADE_YEAR, GRADE_YEAR + 4))
    sid = cur.lastrowid

    for term, start in TERM_STARTS.items():
        conn.execute(
            "INSERT OR REPLACE INTO terms(term,label,start_date,weeks) VALUES (?,?,?,?)",
            (term, TERM_LABELS.get(term, ""), start, 20))

    grades = parse_grades()
    for g in grades:
        conn.execute(
            """INSERT INTO grades(student_id,term,code,name,credits,module,score,score_text,gpa,
                                   is_passed,exam_type,source)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (sid, g["term"], g["code"], g["name"], g["credits"], g["module"],
             g["score"], g["score_text"], g["gpa"], g["is_passed"], g["exam_type"], "jwxt"))

    reqs = parse_requirements()
    for rq in reqs:
        conn.execute(
            """INSERT OR REPLACE INTO grad_requirements(grade,major,module,required_credits,note,doc_id,is_demo)
               VALUES (?,?,?,?,?,NULL,0)""",
            (GRADE_YEAR, MAJOR, rq["module"], rq["required"], rq["note"]))

    # 官方汇总口径（原样保存，仅用于展示与核对）
    facts = parse_official_summary()
    for k, v in facts.items():
        conn.execute(
            "INSERT OR REPLACE INTO student_facts(student_id,key,value,detail,fetched_at)"
            " VALUES (?,?,?,?,datetime('now'))",
            (sid, k, str(v), "学生学业情况查询"))
    for rq in reqs:
        conn.execute(
            "INSERT OR REPLACE INTO student_facts(student_id,key,value,detail,fetched_at)"
            " VALUES (?,?,?,?,datetime('now'))",
            (sid, f"official_earned:{rq['module']}", f"{rq['earned']:.2f}", "学生学业情况查询·模块获得学分"))

    plan = parse_plan_courses()
    for p in plan:
        conn.execute(
            """INSERT INTO plan_courses(student_id,module,code,name,credits,status,score,gpa,suggested_year,source)
               VALUES (?,?,?,?,?,?,?,?,?,'jwxt')""",
            (sid, p["module"], p["code"], p["name"], p["credits"], p["status"],
             p["score"], p["gpa"], p["suggested_year"]))

    # 当前学期课表（从“个人课表查询”列表视图解析；一门课可有多个时间段）
    cur_term = "2026-2027-1"
    sessions = parse_kbcx()
    courses: dict[str, dict] = {}
    for s in sessions:
        c = courses.setdefault(s["name"], {"name": s["name"], "teacher": s["teacher"],
                                            "credits": s["credits"], "sessions": []})
        c["sessions"].append(s)
    for c in courses.values():
        # 模块取学业情况里同名课程的课程性质
        mod_row = conn.execute(
            "SELECT module FROM plan_courses WHERE student_id=? AND name=? LIMIT 1", (sid, c["name"])).fetchone()
        module = mod_row["module"] if mod_row else "专业必修课"
        cur = conn.execute(
            """INSERT INTO courses(student_id,term,code,name,teacher,credits,category,module)
               VALUES (?,?,?,?,?,?,?,?)""",
            (sid, cur_term, "", c["name"], c["teacher"], c["credits"] or 0,
             "必修" if "必修" in module else "选修", module))
        cid = cur.lastrowid
        for s in c["sessions"]:
            conn.execute(
                """INSERT INTO sessions(course_id,weekday,period_start,period_end,weeks,room,campus)
                   VALUES (?,?,?,?,?,?,?)""",
                (cid, s["weekday"], s["period_start"], s["period_end"],
                 s["weeks_raw"] + "周", s["room"], s["campus"]))

    for e in parse_exams():
        conn.execute(
            """INSERT INTO exams(student_id,course_name,exam_at,room,kind,note,is_demo)
               VALUES (?,?,?,?,?,?,0)""",
            (sid, e["course"], e["exam_at"],
             (e["room"] + " " + e["campus"]).strip(), e["title"] or "期末考试",
             "重修" if e["retake"] else ""))

    # 数据来源状态：这次是真实接入
    src = [
        ("jwxt", "教学管理信息服务平台", "ok", "browser",
         "已接入（njwxt.swupl.edu.cn）：课表、成绩、学业情况、考试信息；2026-12-27 只读取回"),
        ("kb_jwc", "教务处制度知识库", "ok", "browser", "已收录公开制度文件，全文可检索"),
        ("ehall", "智慧校园门户", "ok", "browser",
         "已登录（portal.swupl.edu.cn）：现有 31 个服务入口，可跳转教务/学工/财务等系统"),
    ]
    for key, name, status, mode, note in src:
        conn.execute(
            """INSERT OR REPLACE INTO sources(id,student_id,source_key,display_name,status,auth_mode,last_sync_at,note)
               VALUES ((SELECT id FROM sources WHERE student_id=? AND source_key=?),?,?,?,?,?,datetime('now'),?)""",
            (sid, key, sid, key, name, status, mode, note))
    conn.execute(
        """INSERT INTO sync_logs(student_id,source_key,started_at,finished_at,status,items,message)
           VALUES (?,?,datetime('now'),datetime('now'),'ok',?,?)""",
        (sid, "jwxt", len(grades), f"成绩 {len(grades)} 条 / 修读明细 {len(plan)} 条 / 课表 {len(sessions)} 段 / 考试 {len(parse_exams())} 场"))

    conn.commit()
    print(f"学生 {NAME}（{STUDENT_NO}）导入完成")
    print(f"  成绩 {len(grades)} 条 | 修读明细 {len(plan)} 条 | 课表 {len(sessions)} 段 | 考试 {len(parse_exams())} 场 | 培养要求 {len(reqs)} 个模块")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
