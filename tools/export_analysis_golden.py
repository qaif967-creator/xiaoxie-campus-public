"""跨语言计算口径黄金基准生成与新鲜度比对（T-012 / R-13、R-24，PRD 05 §7.2.1）。

把受保护权威实现 app/analysis.py 的计算输出固化为脱敏 fixture tests/fixtures/analysis_golden.json，
供 TS 计算引擎逐值比对。--check 模式只现场重算并与磁盘 fixture 比对，一个字节都不写盘。
合成身份固定 student_no='TEST_0001'、name='基准学生'（隐私扫描门禁要求）。
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

from app import analysis  # noqa: E402

SCHEMA_SQL = (REPO / "app" / "schema.sql").read_text(encoding="utf-8")
OUT_DEFAULT = REPO / "tests" / "fixtures" / "analysis_golden.json"
SOURCE = "app/analysis.py golden benchmark (synthetic + anonymized local schema)"
NOW = "2026-12-28T10:00:00"
ON = "2026-12-28"
TABLE_ORDER = ["students", "terms", "courses", "sessions", "grades", "grad_requirements",
               "plan_courses", "student_facts", "exams", "ddl_items"]


def build_tables() -> dict:
    return {
        "students": [
            {"id": 1, "student_no": "TEST_0001", "name": "基准学生", "college": "法学院",
             "major": "法学", "grade": 2023, "class_name": "法学2301", "campus": "渝北",
             "enroll_year": 2023, "expected_grad_year": 2027, "is_demo": 0},
        ],
        "terms": [
            {"term": "2026-2027-1", "label": "2026-2027学年第一学期", "start_date": "2026-09-07", "weeks": 20},
            {"term": "2026-2027-2", "label": "2026-2027学年第二学期", "start_date": "2027-02-22", "weeks": 20},
        ],
        "courses": [
            {"id": 10, "student_id": 1, "term": "2026-2027-1", "code": "0113510001", "name": "高等数学", "teacher": "张老师", "credits": 4.0, "category": "必修", "module": "公共必修"},
            {"id": 11, "student_id": 1, "term": "2026-2027-1", "code": "0113510002", "name": "大学英语", "teacher": "李老师", "credits": 2.0, "category": "必修", "module": "公共必修"},
            {"id": 12, "student_id": 1, "term": "2026-2027-1", "code": None, "name": "形势与政策", "teacher": "王老师", "credits": 0.25, "category": "必修", "module": "公共必修"},
        ],
        "sessions": [
            {"id": 100, "course_id": 10, "weekday": 1, "period_start": 1, "period_end": 2, "weeks": "1-16(单)", "room": "A101", "campus": "渝北"},
            {"id": 101, "course_id": 10, "weekday": 3, "period_start": 3, "period_end": 4, "weeks": "1-16", "room": "A101", "campus": "渝北"},
            {"id": 102, "course_id": 11, "weekday": 2, "period_start": 1, "period_end": 2, "weeks": "1-8,10-16", "room": "B202", "campus": "渝北"},
            {"id": 103, "course_id": 12, "weekday": 5, "period_start": 7, "period_end": 8, "weeks": "1-8(双)", "room": "C303", "campus": "渝北"},
        ],
        "grades": [
            {"id": 1, "student_id": 1, "term": "2025-2026-1", "code": "0113510001", "name": "高等数学", "credits": 4.0, "module": "公共必修", "score": 50.0, "score_text": None, "gpa": None, "is_passed": 0, "exam_type": "初修", "source": "jwxt"},
            {"id": 2, "student_id": 1, "term": "2025-2026-2", "code": "0113510001", "name": "高等数学", "credits": 4.0, "module": "公共必修", "score": 88.0, "score_text": None, "gpa": None, "is_passed": 1, "exam_type": "重修", "source": "jwxt"},
            {"id": 3, "student_id": 1, "term": "2026-2027-1", "code": "0113510002", "name": "大学英语", "credits": 2.0, "module": "公共必修", "score": 92.0, "score_text": None, "gpa": None, "is_passed": 1, "exam_type": "初修", "source": "jwxt"},
            {"id": 4, "student_id": 1, "term": "2026-2027-1", "code": None, "name": "形势与政策", "credits": 0.25, "module": "公共必修", "score": None, "score_text": "合格", "gpa": None, "is_passed": 1, "exam_type": "考查", "source": "jwxt"},
            {"id": 5, "student_id": 1, "term": "2026-2027-1", "code": "0113510003", "name": "法理学", "credits": 3.0, "module": "专业必修", "score": None, "score_text": "  ", "gpa": None, "is_passed": 1, "exam_type": "初修", "source": "jwxt"},
            {"id": 6, "student_id": 1, "term": "2025-2026-1", "code": "0113510004", "name": "宪法学", "credits": 3.0, "module": "专业必修", "score": 45.0, "score_text": None, "gpa": None, "is_passed": 0, "exam_type": "初修", "source": "jwxt"},
        ],
        "grad_requirements": [
            {"id": 1, "grade": 2023, "major": "法学", "module": "公共必修", "required_credits": 30.0, "note": None, "doc_id": None, "is_demo": 0},
            {"id": 2, "grade": 2023, "major": "法学", "module": "专业必修", "required_credits": 40.0, "note": None, "doc_id": None, "is_demo": 0},
            {"id": 3, "grade": 2023, "major": "法学", "module": "专业选修", "required_credits": 20.0, "note": None, "doc_id": None, "is_demo": 0},
            {"id": 4, "grade": 2023, "major": "法学", "module": "通识选修", "required_credits": 10.0, "note": None, "doc_id": None, "is_demo": 0},
            {"id": 5, "grade": 2023, "major": "法学", "module": "实践环节", "required_credits": 15.0, "note": None, "doc_id": None, "is_demo": 0},
        ],
        "plan_courses": [
            {"id": 1, "student_id": 1, "module": "公共必修", "code": "0113510001", "name": "高等数学", "credits": 4.0, "status": "已修", "score": "88", "gpa": "3.7", "suggested_year": "2025-2026-2", "source": "jwxt"},
            {"id": 2, "student_id": 1, "module": "公共必修", "code": "0113510002", "name": "大学英语", "credits": 2.0, "status": "已修", "score": "92", "gpa": "4.0", "suggested_year": "2026-2027-1", "source": "jwxt"},
            {"id": 3, "student_id": 1, "module": "专业必修", "code": "0113510003", "name": "法理学", "credits": 3.0, "status": "在修", "score": None, "gpa": None, "suggested_year": "2026-2027-1", "source": "jwxt"},
            {"id": 4, "student_id": 1, "module": "专业必修", "code": "0113510004", "name": "宪法学", "credits": 3.0, "status": "未过", "score": "45", "gpa": "0", "suggested_year": "2025-2026-1", "source": "jwxt"},
            {"id": 5, "student_id": 1, "module": "专业选修", "code": "0113510005", "name": "民法学", "credits": 3.0, "status": "未修", "score": None, "gpa": None, "suggested_year": "2026-2027-2", "source": "jwxt"},
            {"id": 6, "student_id": 1, "module": "其他课程", "code": None, "name": "创新创业", "credits": 2.0, "status": "已修", "score": "85", "gpa": "3.7", "suggested_year": "2025-2026-1", "source": "jwxt"},
        ],
        "student_facts": [
            {"id": 1, "student_id": 1, "key": "official_gpa", "value": "3.5", "detail": None, "fetched_at": NOW},
            {"id": 2, "student_id": 1, "key": "official_earned:公共必修", "value": "6.0", "detail": None, "fetched_at": NOW},
            {"id": 3, "student_id": 1, "key": "official_earned:专业必修", "value": "0.0", "detail": None, "fetched_at": NOW},
            {"id": 4, "student_id": 1, "key": "plan_courses_total", "value": "6", "detail": None, "fetched_at": NOW},
            {"id": 5, "student_id": 1, "key": "plan_courses_passed", "value": "3", "detail": None, "fetched_at": NOW},
            {"id": 6, "student_id": 1, "key": "xsxy_stat_time", "value": "2026-12-28 09:00", "detail": None, "fetched_at": NOW},
        ],
        "exams": [
            {"id": 1, "student_id": 1, "course_name": "高等数学", "exam_at": "2026-12-30T09:00:00", "room": "A101", "seat_no": "15", "kind": "期末", "note": None, "is_demo": 0},
            {"id": 2, "student_id": 1, "course_name": "大学英语", "exam_at": "2027-01-05T14:00:00", "room": "B202", "seat_no": "22", "kind": "期末", "note": None, "is_demo": 0},
            {"id": 3, "student_id": 1, "course_name": "已考完科目", "exam_at": "2026-12-20T09:00:00", "room": "C303", "seat_no": "1", "kind": "期末", "note": None, "is_demo": 0},
        ],
        "ddl_items": [
            {"id": 1, "student_id": 1, "title": "提交论文", "due_at": "2026-12-29T12:00:00", "source": "manual", "course": None, "status": "open", "is_demo": 0},
            {"id": 2, "student_id": 1, "title": "已完成任务", "due_at": "2026-12-25T12:00:00", "source": "manual", "course": None, "status": "done", "is_demo": 0},
            {"id": 3, "student_id": 1, "title": "过期未完成任务", "due_at": "2026-12-20T12:00:00", "source": "manual", "course": None, "status": "open", "is_demo": 0},
        ],
    }


def make_conn(tables: dict, extra_rows: dict | None = None) -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    conn.executescript(SCHEMA_SQL)
    for t in TABLE_ORDER:
        for row in tables.get(t, []):
            cols = list(row.keys())
            placeholders = ",".join("?" for _ in cols)
            conn.execute(f"INSERT INTO {t} ({','.join(cols)}) VALUES ({placeholders})", [row[c] for c in cols])
    if extra_rows:
        for t in TABLE_ORDER:
            for row in extra_rows.get(t, []):
                cols = list(row.keys())
                placeholders = ",".join("?" for _ in cols)
                conn.execute(f"INSERT OR REPLACE INTO {t} ({','.join(cols)}) VALUES ({placeholders})", [row[c] for c in cols])
    conn.commit()
    return conn


def _rows(rs):
    return [dict(r) for r in rs]


def compute_cases(tables: dict) -> dict:
    cases: dict = {g: [] for g in [
        "gpa_summary", "latest_effective_grades", "credits_by_module", "in_progress_credits",
        "graduation_check", "plan_todos", "ddl_list", "exams_upcoming", "sessions_in_week", "failed_courses"]}

    def add(group, case_id, args, fn, extra_rows=None):
        conn = make_conn(tables, extra_rows)
        expected = fn(conn)
        conn.close()
        entry = {"case_id": case_id, "args": args, "expected": expected}
        if extra_rows:
            entry["extra_rows"] = extra_rows
        cases[group].append(entry)

    sid = 1
    # gpa_summary（4 例，2 带 extra_rows）
    add("gpa_summary", "gpa_base_01", {"student_id": sid}, lambda c: analysis.gpa_summary(c, sid))
    add("gpa_summary", "gpa_extra_high_02", {"student_id": sid}, lambda c: analysis.gpa_summary(c, sid),
        {"grades": [{"id": 90, "student_id": 1, "term": "2026-2027-1", "code": "X1", "name": "新课高分", "credits": 1.5, "module": "通识选修", "score": 95.0, "score_text": None, "gpa": None, "is_passed": 1, "exam_type": "初修", "source": "jwxt"}]})
    add("gpa_summary", "gpa_extra_kaocha_03", {"student_id": sid}, lambda c: analysis.gpa_summary(c, sid),
        {"grades": [{"id": 91, "student_id": 1, "term": "2026-2027-1", "code": "X2", "name": "考查课", "credits": 2.0, "module": "公共必修", "score": 70.0, "score_text": None, "gpa": None, "is_passed": 1, "exam_type": "考查", "source": "jwxt"}]})
    add("gpa_summary", "gpa_no_official_04", {"student_id": sid}, lambda c: analysis.gpa_summary(c, sid),
        {"student_facts": [{"id": 99, "student_id": 1, "key": "official_gpa", "value": "", "detail": None, "fetched_at": NOW}]})

    # latest_effective_grades（4 例）
    add("latest_effective_grades", "latest_base_01", {"student_id": sid}, lambda c: _rows(analysis.latest_effective_grades(analysis.all_grades(c, sid))))
    add("latest_effective_grades", "latest_retake_02", {"student_id": sid}, lambda c: _rows(analysis.latest_effective_grades(analysis.all_grades(c, sid))),
        {"grades": [{"id": 92, "student_id": 1, "term": "2026-2027-1", "code": "0113510001", "name": "高等数学", "credits": 4.0, "module": "公共必修", "score": None, "score_text": "", "gpa": None, "is_passed": 1, "exam_type": "重修", "source": "jwxt"}]})
    add("latest_effective_grades", "latest_blank_skip_03", {"student_id": sid}, lambda c: _rows(analysis.latest_effective_grades(analysis.all_grades(c, sid))),
        {"grades": [{"id": 93, "student_id": 1, "term": "2026-2027-1", "code": "X3", "name": "未出分新课", "credits": 2.0, "module": "公共必修", "score": None, "score_text": "   ", "gpa": None, "is_passed": 1, "exam_type": "初修", "source": "jwxt"}]})
    add("latest_effective_grades", "latest_text_score_04", {"student_id": sid}, lambda c: _rows(analysis.latest_effective_grades(analysis.all_grades(c, sid))),
        {"grades": [{"id": 94, "student_id": 1, "term": "2026-2027-1", "code": "X4", "name": "等级课", "credits": 1.0, "module": "通识选修", "score": None, "score_text": "优秀", "gpa": None, "is_passed": 1, "exam_type": "初修", "source": "jwxt"}]})

    # credits_by_module（4 例）
    add("credits_by_module", "credits_base_01", {"student_id": sid}, lambda c: analysis.credits_by_module(c, sid))
    add("credits_by_module", "credits_extra_02", {"student_id": sid}, lambda c: analysis.credits_by_module(c, sid),
        {"plan_courses": [{"id": 95, "student_id": 1, "module": "专业选修", "code": "X5", "name": "选修已修", "credits": 2.5, "status": "已修", "score": "80", "gpa": "3.0", "suggested_year": "2026-2027-1", "source": "jwxt"}]})
    add("credits_by_module", "credits_fraction_03", {"student_id": sid}, lambda c: analysis.credits_by_module(c, sid),
        {"plan_courses": [{"id": 96, "student_id": 1, "module": "公共必修", "code": "X6", "name": "形势与政策2", "credits": 0.25, "status": "已修", "score": "合格", "gpa": None, "suggested_year": "2026-2027-1", "source": "jwxt"}]})
    add("credits_by_module", "credits_no_plan_04", {"student_id": 999}, lambda c: analysis.credits_by_module(c, 999))

    # in_progress_credits（4 例）
    add("in_progress_credits", "inprog_base_01", {"student_id": sid, "term": None}, lambda c: analysis.in_progress_credits(c, sid))
    add("in_progress_credits", "inprog_extra_02", {"student_id": sid, "term": None}, lambda c: analysis.in_progress_credits(c, sid),
        {"plan_courses": [{"id": 97, "student_id": 1, "module": "专业选修", "code": "X7", "name": "在修选修", "credits": 3.0, "status": "在修", "score": None, "gpa": None, "suggested_year": "2026-2027-2", "source": "jwxt"}]})
    add("in_progress_credits", "inprog_term_03", {"student_id": sid, "term": "2026-2027-1"}, lambda c: analysis.in_progress_credits(c, sid, "2026-2027-1"))
    add("in_progress_credits", "inprog_empty_04", {"student_id": 999, "term": None}, lambda c: analysis.in_progress_credits(c, 999))

    # graduation_check（5 例，含 official 差额不等与 0 真值回退）
    add("graduation_check", "grad_base_01", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid))
    add("graduation_check", "grad_official_diff_02", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid),
        {"student_facts": [{"id": 100, "student_id": 1, "key": "official_earned:专业选修", "value": "5.0", "detail": None, "fetched_at": NOW},
                            {"id": 101, "student_id": 1, "key": "official_earned:通识选修", "value": "2.0", "detail": None, "fetched_at": NOW}]})
    add("graduation_check", "grad_zero_earned_03", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid),
        {"student_facts": [{"id": 102, "student_id": 1, "key": "official_earned:公共必修", "value": "0", "detail": None, "fetched_at": NOW}]})
    add("graduation_check", "grad_no_student_04", {"student_id": 999}, lambda c: analysis.graduation_check(c, 999))
    add("graduation_check", "grad_extra_todo_05", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid),
        {"plan_courses": [{"id": 103, "student_id": 1, "module": "专业选修", "code": "X8", "name": "未修选修2", "credits": 2.0, "status": "未修", "score": None, "gpa": None, "suggested_year": "2026-2027-2", "source": "jwxt"}]})

    # plan_todos（4 例）
    add("plan_todos", "todos_base_01", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid)["plan_todos"])
    add("plan_todos", "todos_extra_02", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid)["plan_todos"],
        {"plan_courses": [{"id": 104, "student_id": 1, "module": "专业选修", "code": "X9", "name": "未过选修", "credits": 2.0, "status": "未过", "score": "40", "gpa": "0", "suggested_year": "2026-2027-1", "source": "jwxt"}]})
    add("plan_todos", "todos_order_03", {"student_id": sid}, lambda c: analysis.graduation_check(c, sid)["plan_todos"],
        {"plan_courses": [{"id": 105, "student_id": 1, "module": "公共必修", "code": "XA", "name": "在修必修", "credits": 1.0, "status": "在修", "score": None, "gpa": None, "suggested_year": "2026-2027-1", "source": "jwxt"}]})
    add("plan_todos", "todos_empty_04", {"student_id": 999}, lambda c: analysis.graduation_check(c, 999).get("plan_todos", []))

    # ddl_list（4 例）
    add("ddl_list", "ddl_open_01", {"student_id": sid, "include_done": False, "now": NOW}, lambda c: analysis.ddl_list(c, sid, False, datetime.fromisoformat(NOW)))
    add("ddl_list", "ddl_all_02", {"student_id": sid, "include_done": True, "now": NOW}, lambda c: analysis.ddl_list(c, sid, True, datetime.fromisoformat(NOW)))
    add("ddl_list", "ddl_extra_03", {"student_id": sid, "include_done": False, "now": NOW}, lambda c: analysis.ddl_list(c, sid, False, datetime.fromisoformat(NOW)),
        {"ddl_items": [{"id": 90, "student_id": 1, "title": "临期任务", "due_at": "2026-12-28T20:00:00", "source": "manual", "course": None, "status": "open", "is_demo": 0}]})
    add("ddl_list", "ddl_empty_04", {"student_id": 999, "include_done": False, "now": NOW}, lambda c: analysis.ddl_list(c, 999, False, datetime.fromisoformat(NOW)))

    # exams_upcoming（4 例）
    add("exams_upcoming", "exams_base_01", {"student_id": sid, "now": NOW}, lambda c: analysis.exams_upcoming(c, sid, datetime.fromisoformat(NOW)))
    add("exams_upcoming", "exams_extra_02", {"student_id": sid, "now": NOW}, lambda c: analysis.exams_upcoming(c, sid, datetime.fromisoformat(NOW)),
        {"exams": [{"id": 90, "student_id": 1, "course_name": "今晚考试", "exam_at": "2026-12-28T19:00:00", "room": "D404", "seat_no": "9", "kind": "期末", "note": None, "is_demo": 0}]})
    add("exams_upcoming", "exams_bad_date_03", {"student_id": sid, "now": NOW}, lambda c: analysis.exams_upcoming(c, sid, datetime.fromisoformat(NOW)),
        {"exams": [{"id": 91, "student_id": 1, "course_name": "坏日期考试", "exam_at": "not-a-date", "room": "E505", "seat_no": "1", "kind": "期末", "note": None, "is_demo": 0}]})
    add("exams_upcoming", "exams_empty_04", {"student_id": 999, "now": NOW}, lambda c: analysis.exams_upcoming(c, 999, datetime.fromisoformat(NOW)))

    # sessions_in_week（4 例）
    add("sessions_in_week", "sessions_w1_01", {"student_id": sid, "term": "2026-2027-1", "week": 1}, lambda c: analysis.sessions_in_week(c, sid, "2026-2027-1", 1))
    add("sessions_in_week", "sessions_w2_02", {"student_id": sid, "term": "2026-2027-1", "week": 2}, lambda c: analysis.sessions_in_week(c, sid, "2026-2027-1", 2))
    add("sessions_in_week", "sessions_w9_03", {"student_id": sid, "term": "2026-2027-1", "week": 9}, lambda c: analysis.sessions_in_week(c, sid, "2026-2027-1", 9))
    add("sessions_in_week", "sessions_extra_04", {"student_id": sid, "term": "2026-2027-1", "week": 3}, lambda c: analysis.sessions_in_week(c, sid, "2026-2027-1", 3),
        {"sessions": [{"id": 900, "course_id": 10, "weekday": 5, "period_start": 5, "period_end": 6, "weeks": "3-16(单)", "room": "F606", "campus": "渝北"}]})

    # failed_courses（4 例）
    add("failed_courses", "failed_base_01", {"student_id": sid}, lambda c: analysis.failed_courses(c, sid))
    add("failed_courses", "failed_extra_02", {"student_id": sid}, lambda c: analysis.failed_courses(c, sid),
        {"grades": [{"id": 95, "student_id": 1, "term": "2026-2027-1", "code": "XB", "name": "新不及格", "credits": 2.0, "module": "专业选修", "score": 30.0, "score_text": None, "gpa": None, "is_passed": 0, "exam_type": "初修", "source": "jwxt"}]})
    add("failed_courses", "failed_retake_pass_03", {"student_id": sid}, lambda c: analysis.failed_courses(c, sid),
        {"grades": [{"id": 96, "student_id": 1, "term": "2026-2027-1", "code": "0113510004", "name": "宪法学", "credits": 3.0, "module": "专业必修", "score": 75.0, "score_text": None, "gpa": None, "is_passed": 1, "exam_type": "重修", "source": "jwxt"}]})
    add("failed_courses", "failed_empty_04", {"student_id": 999}, lambda c: analysis.failed_courses(c, 999))

    return cases


def build_rounding_cases() -> dict:
    py_round_pairs = [(0.5, 0), (1.5, 0), (2.5, 0), (3.5, 0), (-0.5, 0), (-1.5, 0),
                      (2.675, 2), (0.125, 2), (0.135, 2), (1.005, 2), (2.5, 1), (0.25, 1),
                      (0.35, 1), (1.25, 1), (1.35, 1), (88.0, 2), (3.14159, 3), (0.0, 2), (12.345, 2)]
    py_round = [{"x": x, "n": n, "expected": round(x, n)} for x, n in py_round_pairs]
    scores = [95, 90, 89, 85, 84, 82, 81, 78, 77, 75, 74, 72, 71, 68, 67, 64, 63, 60, 59, 0, None]
    score_to_gpa = [{"score": s, "expected": analysis._score_to_gpa(s)} for s in scores]
    return {"py_round": py_round, "score_to_gpa": score_to_gpa}


def build_golden() -> dict:
    tables = build_tables()
    cases = compute_cases(tables)
    return {
        "source": SOURCE,
        "student": tables["students"][0],
        "tables": tables,
        "cases": cases,
        "rounding_cases": build_rounding_cases(),
    }


def count_cases(cases: dict) -> int:
    return sum(len(v) for v in cases.values())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--out", default=str(OUT_DEFAULT))
    args = ap.parse_args()
    out = Path(args.out)

    golden = build_golden()
    groups = len(golden["cases"])
    total = count_cases(golden["cases"])

    if args.check:
        if not out.exists():
            print(json.dumps({"ok": False, "identical": False, "mismatches": total, "groups": groups,
                              "cases": total, "wrote_file": False, "summary": "fixture 不存在"}, ensure_ascii=False))
            sys.exit(1)
        disk = json.loads(out.read_text(encoding="utf-8"))
        mismatches = 0
        for g, arr in golden["cases"].items():
            disk_arr = disk.get("cases", {}).get(g, [])
            for i, entry in enumerate(arr):
                if i >= len(disk_arr) or disk_arr[i].get("expected") != entry["expected"]:
                    mismatches += 1
        if disk.get("rounding_cases") != golden["rounding_cases"]:
            mismatches += 1
        identical = mismatches == 0 and disk.get("cases") == golden["cases"]
        print(json.dumps({"ok": identical, "identical": identical, "mismatches": mismatches, "groups": groups,
                          "cases": total, "wrote_file": False,
                          "summary": f"identical={str(identical).lower()} mismatches={mismatches} cases={total}"}, ensure_ascii=False))
        sys.exit(0 if identical else 1)

    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(f".{out.name}.tmp.{os.getpid()}")
    text = json.dumps(golden, ensure_ascii=False, indent=2)
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    json.loads(tmp.read_text(encoding="utf-8"))  # 复核
    os.replace(tmp, out)
    print(json.dumps({"ok": True, "identical": True, "mismatches": 0, "groups": groups, "cases": total,
                      "wrote_file": True, "output_file": out.as_posix(),
                      "summary": f"identical=true mismatches=0 cases={total} groups={groups}"}, ensure_ascii=False))
    sys.exit(0)


if __name__ == "__main__":
    main()