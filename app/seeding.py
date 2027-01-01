"""演示数据（明确标记 is_demo=1，绝不冒充真实个人数据或官方培养方案）。"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta

from .analysis import _score_to_gpa

FIG = "演示同学"
STUDENT_NO = "2023DEMO001"

# (学期, 课程名, 学分, 模块, 分数或等级, 类型)
GRADES: list[tuple] = [
    ("2023-2024-1", "法理学（上）", 4, "公共必修", 88, "初修"),
    ("2023-2024-1", "宪法学", 3, "公共必修", 91, "初修"),
    ("2023-2024-1", "中国法制史", 3, "专业必修", 79, "初修"),
    ("2023-2024-1", "大学英语（一）", 3, "公共必修", 76, "初修"),
    ("2023-2024-1", "体育（一）", 1, "公共必修", 85, "初修"),
    ("2023-2024-1", "思想道德与法治", 3, "公共必修", 90, "初修"),
    ("2023-2024-1", "军训", 2, "实践环节", "优秀", "考查"),

    ("2023-2024-2", "法理学（下）", 3, "公共必修", 84, "初修"),
    ("2023-2024-2", "刑法总论", 4, "专业必修", 72, "初修"),
    ("2023-2024-2", "民法总论", 4, "专业必修", 81, "初修"),
    ("2023-2024-2", "大学英语（二）", 3, "公共必修", 82, "初修"),
    ("2023-2024-2", "体育（二）", 1, "公共必修", 88, "初修"),
    ("2023-2024-2", "中国近现代史纲要", 3, "公共必修", 89, "初修"),
    ("2023-2024-2", "大学生心理健康", 1, "通识选修", 90, "初修"),

    ("2024-2025-1", "行政法学", 3, "专业必修", 78, "初修"),
    ("2024-2025-1", "民事诉讼法学", 3, "专业必修", 86, "初修"),
    ("2024-2025-1", "刑事诉讼法学", 3, "专业必修", 69, "初修"),
    ("2024-2025-1", "商法学", 3, "专业选修", 92, "初修"),
    ("2024-2025-1", "大学英语（三）", 3, "公共必修", 74, "初修"),
    ("2024-2025-1", "体育（三）", 1, "公共必修", 83, "初修"),
    ("2024-2025-1", "马克思主义基本原理", 3, "公共必修", 87, "初修"),

    ("2024-2025-2", "国际法学", 3, "专业选修", 77, "初修"),
    ("2024-2025-2", "经济法学", 3, "专业选修", 80, "初修"),
    ("2024-2025-2", "知识产权法学", 2, "专业选修", 85, "初修"),
    ("2024-2025-2", "法律逻辑学", 2, "专业必修", 73, "初修"),
    ("2024-2025-2", "大学英语（四）", 3, "公共必修", 56, "初修"),
    ("2024-2025-2", "体育（四）", 1, "公共必修", 90, "初修"),
    ("2024-2025-2", "习近平新时代中国特色社会主义思想概论", 3, "公共必修", 88, "初修"),
    ("2024-2025-2", "社会实践", 2, "实践环节", "通过", "考查"),
    ("2024-2025-2", "中国哲学史", 2, "通识选修", 86, "初修"),

    ("2025-2026-1", "大学英语（四）", 3, "公共必修", 78, "重修"),
    ("2025-2026-1", "证据法学", 2, "专业选修", 84, "初修"),
    ("2025-2026-1", "法律文书写作", 2, "专业选修", 91, "初修"),
    ("2025-2026-1", "合同法学", 3, "专业选修", 86, "初修"),
    ("2025-2026-1", "侵权责任法学", 2, "专业选修", 79, "初修"),
    ("2025-2026-1", "刑事政策学", 2, "专业选修", 58, "初修"),
    ("2025-2026-1", "模拟法庭", 2, "实践环节", "优秀", "考查"),
    ("2025-2026-1", "社会学概论", 2, "通识选修", 82, "初修"),

    ("2025-2026-2", "毕业论文开题", 2, "实践环节", "通过", "考查"),
    ("2025-2026-2", "专业实习", 4, "实践环节", "优秀", "考查"),
    ("2025-2026-2", "劳动与社会保障法学", 2, "专业选修", 75, "初修"),
    ("2025-2026-2", "环境与资源保护法学", 2, "专业选修", 83, "初修"),
    ("2025-2026-2", "逻辑学导论", 2, "通识选修", 80, "初修"),
    ("2025-2026-2", "艺术鉴赏", 1, "通识选修", 92, "初修"),
]

# 本学期（2026-2027-1）在修课程: (课程名, 学分, 模块, 教师, 周几, 起节, 止节, 周次, 教室)
CURRENT_COURSES: list[tuple] = [
    ("法理学专题", 2, "专业必修", "周明", 1, 1, 2, "1-16周", "渝北·三教 201"),
    ("刑法分论", 4, "专业必修", "陈立", 2, 3, 4, "1-16周", "渝北·三教 305"),
    ("公证与律师制度", 2, "专业选修", "何静", 2, 5, 6, "9-16周", "渝北·三教 108"),
    ("司法文书", 2, "专业选修", "王磊", 3, 5, 6, "1-16周", "渝北·三教 402"),
    ("法律英语", 2, "专业选修", "李珊", 4, 3, 4, "1-16周", "渝北·三教 108"),
]

# 培养方案（演示用样例结构，非官方）
REQUIREMENTS: list[tuple] = [
    ("公共必修", 38, "思政、外语、体育、法学基础课"),
    ("专业必修", 28, "法学核心课程（含法理学专题、刑法分论）"),
    ("专业选修", 24, "专业方向选修"),
    ("通识选修", 8, "跨学科通识课"),
    ("实践环节", 12, "军训、社会实践、模拟法庭、专业实习等"),
]

# 距现在多少小时截止
DDL: list[tuple] = [
    ("毕业论文开题报告（修改稿）", 4, "jwc", "毕业论文"),
    ("刑法分论 · 案例分析作业", 30, "manual", "刑法分论"),
    ("法律英语 · Presentation", 76, "manual", "法律英语"),
    ("专业实习鉴定表", 120, "manual", "专业实习"),
]

EXAMS: list[tuple] = [
    ("刑法分论", "2027-01-05T09:00", "渝北·三教 302", "期末"),
    ("法理学专题", "2027-01-08T14:30", "渝北·三教 201", "期末"),
    ("法律英语", "2027-01-12T09:00", "渝北·三教 305", "期末"),
]

NOTICES: list[tuple] = [
    ("关于 2026-2027 学年第一学期期末考试安排的通知", "2026-12-18", "教务处", "考试",
     "期末考试定于 2027 年 1 月 5 日至 1 月 16 日进行，具体场次以教务系统为准。"),
    ("关于开展 2026 年国家奖学金、国家励志奖学金评审工作的通知", "2026-12-15", "学生处", "奖助",
     "申请材料提交截止 12 月 30 日，请通过智慧校园门户「奖学金申请」提交。"),
    ("关于 2027 届本科毕业生学历学位电子注册图像采集的通知", "2026-12-10", "教务处", "毕业",
     "未完成图像采集将影响毕业证书制作，请于 2027 年 1 月 15 日前完成。"),
]

SERVICES: list[tuple] = [
    ("教务管理系统", "学业", "https://jwc.swupl.edu.cn/", "课表、成绩、选课、考试安排"),
    ("智慧校园门户（掌上西政）", "综合", "https://portal.swupl.edu.cn/", "学生证补办、请销假、奖助申请、报修等业务入口"),
    ("图书馆", "学习", "http://lib.swupl.edu.cn/", "借阅查询、座位预约、电子资源"),
    ("学工系统", "学工", "http://xlxt.swupl.edu.cn/sso/caslogin.do", "奖惩、资助、宿舍、请假"),
    ("本科教学管理制度", "制度", "https://jwc.swupl.edu.cn/glzd/xsjxglzd/index.htm", "学籍、考试、选课、转专业等正式文件"),
    ("教务处办事指南", "办事", "https://jwc.swupl.edu.cn/bszn/index.htm", "成绩盖章、学籍异动、毕业证明等流程"),
    ("学生下载专区", "办事", "https://jwc.swupl.edu.cn/cybg/xsxzzq/index.htm", "各类申请表、证明模板"),
    ("西南政法大学新闻网", "资讯", "https://news.swupl.edu.cn/", "学校新闻与公告"),
    ("教育信息技术中心", "支持", "https://itc.swupl.edu.cn/", "校园网、信息化服务"),
]


def _term_start(today: date) -> date:
    """让今天恰好落在第 14 周：起点 = 本周一往前推 13 周。"""
    monday = today - timedelta(days=today.weekday())
    return monday - timedelta(weeks=13)


def seed_demo(conn: sqlite3.Connection, force: bool = False) -> dict[str, int]:
    existing = conn.execute("SELECT id FROM students WHERE student_no = ?", (STUDENT_NO,)).fetchone()
    if existing and not force:
        return {"skipped": 1}
    if existing:
        sid = existing["id"]
        conn.execute("DELETE FROM sync_logs WHERE student_id = ?", (sid,))
        conn.execute("DELETE FROM students WHERE id = ?", (sid,))  # 级联删成绩/课程/DDL/考试
        conn.execute("DELETE FROM notices WHERE is_demo = 1")

    today = date.today()
    cur_term = "2026-2027-1"
    terms = [
        ("2023-2024-1", "大一上", "2023-09-04", 20),
        ("2023-2024-2", "大一下", "2024-02-26", 20),
        ("2024-2025-1", "大二上", "2024-09-02", 20),
        ("2024-2025-2", "大二下", "2025-02-24", 20),
        ("2025-2026-1", "大三上", "2025-09-01", 20),
        ("2025-2026-2", "大三下", "2026-02-23", 20),
        (cur_term, "大四上", _term_start(today).isoformat(), 20),
    ]
    for t in terms:
        conn.execute(
            "INSERT OR REPLACE INTO terms(term,label,start_date,weeks) VALUES (?,?,?,?)", t)

    cur = conn.execute(
        """INSERT INTO students(student_no,name,college,major,grade,class_name,campus,
                                enroll_year,expected_grad_year,is_demo)
           VALUES (?,?,?,?,?,?,?,?,?,1)""",
        (STUDENT_NO, FIG, "法学院", "法学", 2023, "法学 2023 级 1 班", "渝北", 2023, 2027),
    )
    sid = cur.lastrowid

    # --- 成绩 ---
    for term, name, credits, module, score, exam_type in GRADES:
        if isinstance(score, str):
            conn.execute(
                """INSERT INTO grades(student_id,term,name,credits,module,score,score_text,gpa,
                                       is_passed,exam_type,source) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (sid, term, name, credits, module, None, score, None, 1, exam_type, "demo"))
        else:
            conn.execute(
                """INSERT INTO grades(student_id,term,name,credits,module,score,score_text,gpa,
                                       is_passed,exam_type,source) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                (sid, term, name, credits, module, float(score), None, _score_to_gpa(float(score)),
                 1 if score >= 60 else 0, exam_type, "demo"))

    # --- 本学期在修课程 + 课表 ---
    for name, credits, module, teacher, wd, ps, pe, weeks, room in CURRENT_COURSES:
        code = "DEMO-" + name
        cur = conn.execute(
            """INSERT INTO courses(student_id,term,code,name,teacher,credits,category,module)
               VALUES (?,?,?,?,?,?,?,?)""",
            (sid, cur_term, code, name, teacher, credits,
             "必修" if module in ("公共必修", "专业必修") else "选修", module))
        cid = cur.lastrowid
        conn.execute(
            """INSERT INTO sessions(course_id,weekday,period_start,period_end,weeks,room,campus)
               VALUES (?,?,?,?,?,?,?)""",
            (cid, wd, ps, pe, weeks, room, "渝北"))

    # --- 培养方案（演示） ---
    for module, credits, note in REQUIREMENTS:
        conn.execute(
            """INSERT OR REPLACE INTO grad_requirements(grade,major,module,required_credits,note,is_demo)
               VALUES (?,?,?,?,?,1)""",
            (2023, "法学", module, credits, note))

    # --- DDL（相对今天生成，保证演示永远“有临期”） ---
    now = datetime.now().replace(second=0, microsecond=0)
    for title, offset_hours, source, course in DDL:
        # 落到当天 23:59，演示时间看起来自然
        due_dt = (now + timedelta(hours=offset_hours)).replace(hour=23, minute=59, second=0, microsecond=0)
        if due_dt <= now:
            due_dt += timedelta(days=1)
        due = due_dt.isoformat(timespec="seconds")
        conn.execute(
            """INSERT INTO ddl_items(student_id,title,due_at,source,course,status,is_demo)
               VALUES (?,?,?,?,?, 'open', 1)""", (sid, title, due, source, course))

    for name, at, room, kind in EXAMS:
        conn.execute(
            """INSERT INTO exams(student_id,course_name,exam_at,room,kind,is_demo)
               VALUES (?,?,?,?,?,1)""", (sid, name, at, room, kind))

    for title, pub, source, cat, summary in NOTICES:
        conn.execute(
            """INSERT INTO notices(title,published,source,category,summary,is_demo)
               VALUES (?,?,?,?,?,1)""", (title, pub, source, cat, summary))

    conn.execute("DELETE FROM campus_services")
    for name, cat, url, desc in SERVICES:
        conn.execute(
            """INSERT INTO campus_services(name,category,entry_url,description,is_official)
               VALUES (?,?,?,?,1)""", (name, cat, url, desc))

    # --- 数据源状态（如实标注：演示数据 + 未验证） ---
    src_rows = [
        ("jwc", "本科教务系统", "unverified", "browser",
         "已确认站点存在且渲染可读；个人数据（课表/成绩）需登录后验证，尚未接入"),
        ("ehall", "智慧校园门户", "unverified", "browser",
         "已确认跳转至 portal.swupl.edu.cn；未登录，功能待验证"),
        ("kb_jwc", "教务处制度知识库", "ok", "browser",
         "已抓取公开制度文件：学籍/考试/培养/奖惩等，全文可检索"),
    ]
    for key, name, status, mode, note in src_rows:
        conn.execute(
            """INSERT INTO sources(student_id,source_key,display_name,status,auth_mode,last_sync_at,note)
               VALUES (?,?,?,?,?,datetime('now'),?)""", (sid, key, name, status, mode, note))

    conn.execute(
        """INSERT INTO sync_logs(student_id,source_key,started_at,finished_at,status,items,message)
           VALUES (?,?,datetime('now'),datetime('now'),'ok',?, ?)""",
        (sid, "kb_jwc", 29, "制度知识库初始索引导入"))

    conn.commit()
    return {"student_id": sid, "grades": len(GRADES), "courses": len(CURRENT_COURSES)}
