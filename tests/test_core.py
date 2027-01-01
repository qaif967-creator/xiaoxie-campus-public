"""核心逻辑测试（标准库 unittest，零额外依赖）。

运行： python -m unittest tests.test_core -v
"""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import agent, analysis, bootstrap, config, db, kb  # noqa: E402
from app.weeks import parse_weeks  # noqa: E402


class WeekParserTest(unittest.TestCase):
    def test_common_forms(self):
        self.assertEqual(parse_weeks("1-16周"), list(range(1, 17)))
        self.assertEqual(parse_weeks("1-16周(单)"), [1, 3, 5, 7, 9, 11, 13, 15])
        self.assertEqual(parse_weeks("1-16周(双)"), [2, 4, 6, 8, 10, 12, 14, 16])
        self.assertEqual(parse_weeks("1-8,10-16周"), list(range(1, 9)) + list(range(10, 17)))
        self.assertEqual(parse_weeks("4-18周"), list(range(4, 19)))
        self.assertEqual(parse_weeks("2-16周(双)"), [2, 4, 6, 8, 10, 12, 14, 16])
        self.assertEqual(parse_weeks(""), [])
        self.assertEqual(parse_weeks(None), [])
        self.assertEqual(parse_weeks("第3周"), [3])

    def test_range_never_zero_or_over_max(self):
        for w in parse_weeks("0-50周"):
            self.assertGreaterEqual(w, 1)
            self.assertLessEqual(w, 30)


class KbChunkTest(unittest.TestCase):
    def test_chunks_by_article(self):
        text = "西政校发〔2021〕1号\n第一章 总则\n第一条 为规范管理，制定本办法。\n第二章 学籍\n第二条 学生应当按时注册。\n（一）按时缴费\n第三条 本办法自发布之日起施行。"
        chunks = kb.chunk_document(text)
        self.assertEqual([c["article_no"] for c in chunks], ["第一条", "第二条", "第三条"])
        self.assertIn("第二章 学籍", chunks[1]["chapter"])
        self.assertIn("按时缴费", chunks[1]["text"])  # 子项并入所属条

    def test_fallback_without_articles(self):
        text = "\n".join(["这是一段没有条款结构的说明文字。" * 8 for _ in range(8)])
        chunks = kb.chunk_document(text)
        self.assertGreaterEqual(len(chunks), 2)
        self.assertIsNone(chunks[0]["article_no"])

    def test_bigram(self):
        self.assertIn("转专", kb.bigrams("转专业"))
        self.assertEqual(kb.bigrams("a b"), ["a", "b"])

    def test_clean_query(self):
        self.assertIn("转专业", kb._clean_query("转专业需要什么条件"))
        self.assertNotIn("什么", kb._clean_query("转专业需要什么条件"))


class CoreLogicTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls.tmpdir.name) / "test.db"
        cls.conn = db.connect(cls.db_path)
        bootstrap.ensure_ready(cls.conn)
        # 用隔离库里的学生
        cls.sid = db.active_student(cls.conn)["id"]

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()
        cls.tmpdir.cleanup()

    # ---- 学分 / 毕业审核 ----
    def test_credits_by_module(self):
        m = analysis.credits_by_module(self.conn, self.sid)
        self.assertEqual(m["公共必修"], 38.0)
        self.assertEqual(m["专业必修"], 22.0)
        self.assertEqual(m["专业选修"], 24.0)
        self.assertEqual(m["通识选修"], 8.0)
        self.assertEqual(m["实践环节"], 12.0)

    def test_retake_replaces_original(self):
        rows = analysis.all_grades(self.conn, self.sid)
        eng = [r for r in rows if r["name"] == "大学英语（四）"]
        self.assertEqual(len(eng), 2)                       # 一次不及格 + 一次重修
        latest = {r["name"]: r for r in rows}
        self.assertEqual(latest["大学英语（四）"]["exam_type"], "重修")
        self.assertEqual(latest["大学英语（四）"]["is_passed"], 1)

    def test_passed_retake_counted_once(self):
        # 公共必修 38 里，大英四只算 3 学分一次
        m = analysis.credits_by_module(self.conn, self.sid)
        self.assertEqual(m["公共必修"], 38.0)

    def test_failed_courses(self):
        f = {x["name"] for x in analysis.failed_courses(self.conn, self.sid)}
        self.assertIn("刑事政策学", f)
        self.assertNotIn("大学英语（四）", f)   # 已重修通过

    def test_graduation_check(self):
        g = analysis.graduation_check(self.conn, self.sid)
        self.assertTrue(g["has_plan"])
        self.assertTrue(g["is_demo_plan"])
        self.assertEqual(g["total_required"], 110.0)
        self.assertEqual(g["total_passed"], 104.0)
        self.assertEqual(g["total_gap"], 6.0)
        by = {m["module"]: m for m in g["modules"]}
        self.assertEqual(by["专业必修"]["status"], "projected")   # 在修 6 学分可补齐
        self.assertEqual(by["专业必修"]["gap"], 6.0)
        self.assertEqual(by["公共必修"]["status"], "met")

    def test_gpa(self):
        g = analysis.gpa_summary(self.conn, self.sid)
        self.assertIsNotNone(g["gpa"])
        self.assertGreater(g["gpa"], 2.0)
        self.assertLess(g["gpa"], 4.0)
        self.assertGreater(len(g["by_term"]), 3)

    # ---- 课表 ----
    def test_schedule_week(self):
        row = self.conn.execute("SELECT term FROM terms WHERE label='大四上'").fetchone()
        term = row["term"]
        cur = analysis.term_week(self.conn, term)[1]
        self.assertEqual(cur, 14)
        sessions = analysis.sessions_in_week(self.conn, self.sid, term, cur)
        self.assertEqual(len(sessions), 5)
        # 9-16 周的课在第 8 周不应出现
        and_early = [s for s in analysis.sessions_in_week(self.conn, self.sid, term, 5)]
        self.assertNotIn("公证与律师制度", [s["course"] for s in and_early])

    def test_sessions_on_sunday_is_empty(self):
        today = date.today()
        self.assertEqual(today.isoweekday(), 7)
        self.assertEqual(analysis.sessions_on_date(self.conn, self.sid, today), [])
        mon = today + timedelta(days=1)
        self.assertEqual(len(analysis.sessions_on_date(self.conn, self.sid, mon)), 1)

    # ---- 知识库 ----
    def test_kb_index(self):
        s = kb.doc_stats(self.conn)
        self.assertGreaterEqual(s["documents"], 28)
        self.assertGreater(s["articles"], 500)

    def test_kb_search_transfer_major(self):
        hits = kb.search(self.conn, "转专业需要什么条件", limit=5)
        self.assertTrue(hits)
        titles = [h["title"] for h in hits]
        self.assertTrue(any("转专业" in t for t in titles), titles)
        self.assertTrue(any(h["article_no"] for h in hits))

    def test_kb_search_exam_cheating(self):
        hits = kb.search(self.conn, "考试作弊怎么处理", limit=5)
        self.assertTrue(any("考试违规" in h["title"] for h in hits))

    def test_kb_search_nonsense_returns_low_scores(self):
        hits = kb.search(self.conn, "量子纠缠与火箭发射", limit=5)
        if hits:
            self.assertLess(hits[0]["score"], agent.POLICY_CONFIDENCE_THRESHOLD)

    # ---- Agent ----
    def test_router_intents(self):
        cases = {
            "我下周三有什么课": "schedule",
            "我成绩怎么样": "grades",
            "我修了多少学分": "credits",
            "还差多少学分毕业": "graduation",
            "有什么作业要交": "ddl",
            "考试什么时候": "exam",
            "转专业需要什么条件": "policy",
            "你能做什么": "help",
        }
        for q, want in cases.items():
            self.assertEqual(agent.route(q)["intent"], want, q)

    def test_answer_schedule_next_week(self):
        res = agent.answer(self.conn, "我下周三有什么课", student_id=self.sid)
        self.assertEqual(res["intent"], "schedule")
        self.assertIn("周三", res["answer"])
        self.assertIn("司法文书", res["answer"])

    def test_answer_graduation(self):
        res = agent.answer(self.conn, "还差多少学分毕业", student_id=self.sid)
        self.assertIn("还差", res["answer"])
        self.assertIn("6", res["answer"])
        self.assertIn("专业必修", res["answer"])

    def test_answer_policy_has_citation(self):
        res = agent.answer(self.conn, "转专业需要什么条件", student_id=self.sid)
        self.assertEqual(res["intent"], "policy")
        self.assertTrue(res["citations"])
        self.assertTrue(res["citations"][0]["article_no"])
        self.assertIn("《", res["answer"])

    def test_answer_policy_rejects_unknown(self):
        res = agent.answer(self.conn, "量子纠缠与火箭发射", student_id=self.sid)
        self.assertEqual(res["citations"], [])
        self.assertIn("没有", res["answer"])

    def test_answer_ddl_and_exam(self):
        r1 = agent.answer(self.conn, "有什么作业要交", student_id=self.sid)
        self.assertIn("待办", r1["answer"])
        r2 = agent.answer(self.conn, "考试什么时候", student_id=self.sid)
        self.assertIn("刑法分论", r2["answer"])

    def test_answer_grades(self):
        r = agent.answer(self.conn, "我成绩怎么样", student_id=self.sid)
        self.assertIn("绩点", r["answer"])
        self.assertIn("刑事政策学", r["answer"])


class CreditAccountingTest(unittest.TestCase):
    """真实数据暴露过的两个口径 bug：0.25 学分逐步四舍五入、其他课程混入通识必修。"""

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.conn = db.connect(Path(self.tmpdir.name) / "c.db")
        db.init_db(self.conn)
        cur = self.conn.execute(
            "INSERT INTO students(student_no,name,major,grade,is_demo) VALUES ('2023100000','测试','金融工程',2023,0)")
        self.sid = cur.lastrowid

    def tearDown(self):
        self.conn.close()
        self.tmpdir.cleanup()

    def _add_plan(self, module, rows):
        for name, cr, status in rows:
            self.conn.execute(
                "INSERT INTO plan_courses(student_id,module,name,credits,status) VALUES (?,?,?,?,?)",
                (self.sid, module, name, cr, status))

    def test_no_rounding_drift_on_quarter_credits(self):
        # 6 门 0.25 学分 + 4 门 3 学分，正确合计应为 13.5（不是被逐步四舍五入后的数）
        rows = [(f"形势与政策({i})", 0.25, "已修") for i in range(6)]
        rows += [(f"思政课{i}", 3.0, "已修") for i in range(4)]
        self._add_plan("思想政治理论课", rows)
        self.conn.commit()
        got = analysis.credits_by_module(self.conn, self.sid)["思想政治理论课"]
        self.assertAlmostEqual(got, 13.5, places=4)

    def test_grades_fallback_also_no_drift(self):
        for i in range(6):
            self.conn.execute(
                "INSERT INTO grades(student_id,term,name,credits,module,score,is_passed) "
                "VALUES (?,?,?,0.25,'思想政治理论课',70,1)", (self.sid, f"2023-2024-{i%2+1}", f"形势{i}"))
        self.conn.commit()
        self.assertAlmostEqual(
            analysis.credits_by_module(self.conn, self.sid)["思想政治理论课"], 1.5, places=4)

    def test_other_courses_excluded_from_module_credits(self):
        # 通识必修：12 门已修共 31 学分 + 4 门体育未修共 4 学分；另有 4 门“其他课程”已修 4 学分
        self._add_plan("通识必修课",
                       [(f"英语{i}", 3.0, "已修") for i in range(9)]
                       + [("大学语文", 2.0, "已修"), ("心理健康", 1.0, "已修"), ("国家安全", 1.0, "已修")]
                       + [(f"体育({i})", 1.0, "未修") for i in range(1, 5)])
        self.conn.execute("INSERT INTO grad_requirements(grade,major,module,required_credits) "
                          "VALUES (2023,'金融工程','通识必修课',35)")
        self.conn.commit()
        gc = analysis.graduation_check(self.conn, self.sid)
        self.assertAlmostEqual(gc["total_passed"], 31.0, places=4)
        self.assertAlmostEqual(gc["total_gap"], 4.0, places=4)
        self.assertEqual(len(gc["plan_todos"]), 4)

    def test_zero_score_not_lost(self):
        # 0 分不能被 or 当成 None：补考 0 分的课，未通过列表应显示 0
        self.conn.execute(
            "INSERT INTO grades(student_id,term,name,credits,module,score,gpa,is_passed,exam_type) "
            "VALUES (?,?,?,?,?,0,0,0,'补考一')", (self.sid, "2025-2026-2", "金融工程学", 3.0, "专业必修课"))
        self.conn.commit()
        fails = analysis.failed_courses(self.conn, self.sid)
        self.assertEqual(len(fails), 1)
        r = agent.answer(self.conn, "我成绩怎么样", student_id=self.sid)
        self.assertIn("0", r["answer"].split("未通过：")[1])
        self.assertNotIn("None", r["answer"])
        self.assertEqual(agent._fmt_score(0.0, None), "0")
        self.assertEqual(agent._fmt_score(60.0, None), "60")
        self.assertEqual(agent._fmt_score(None, "良好"), "良好")

    def test_status_failed_and_doing(self):
        self._add_plan("专业必修课", [("金融工程学", 3.0, "未过"), ("会计", 3.0, "已修")])
        self._add_plan("思想政治理论课", [("形势与政策（7）", 0.25, "在修")])
        self.conn.execute("INSERT INTO grad_requirements(grade,major,module,required_credits) "
                          "VALUES (2023,'金融工程','专业必修课',48)")
        self.conn.commit()
        gc = analysis.graduation_check(self.conn, self.sid)
        self.assertAlmostEqual(gc["total_passed"], 3.0, places=4)  # 未过不计入已获
        self.assertEqual(gc["plan_todos"][0]["status"], "未过")   # 未过排最前
        self.assertAlmostEqual(gc["total_in_progress"], 0.25, places=4)


if __name__ == "__main__":
    unittest.main(verbosity=2)
