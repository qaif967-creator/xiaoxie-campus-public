"""端到端接口测试：真实启动服务，用 HTTP 请求逐项验证。

运行： python -m tests.test_api       （或 python tests/test_api.py）
"""
from __future__ import annotations

import json
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 8791
BASE = f"http://127.0.0.1:{PORT}"

results: list[tuple[bool, str, str]] = []


def check(name: str, cond: bool, detail: str = "") -> None:
    results.append((bool(cond), name, detail))
    print(("  PASS " if cond else "  FAIL ") + name + (f"  ({detail})" if detail and not cond else ""))


def get(path: str):
    with urllib.request.urlopen(BASE + path, timeout=20) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def post(path: str, payload: dict):
    req = urllib.request.Request(
        BASE + path, data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status, json.loads(r.read().decode("utf-8"))


def wait_up(seconds: int = 40) -> bool:
    t0 = time.time()
    while time.time() - t0 < seconds:
        try:
            with urllib.request.urlopen(BASE + "/api/health", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.4)
    return False


def main() -> int:
    proc = subprocess.Popen(
        [sys.executable, "run.py", "--port", str(PORT)], cwd=str(ROOT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    try:
        if not wait_up():
            print("服务没有起来：")
            print(proc.stdout.read()[-2000:] if proc.stdout else "")
            return 2
        print("服务已启动，开始检查接口……")

        # 页面
        with urllib.request.urlopen(BASE + "/", timeout=10) as r:
            html = r.read().decode("utf-8")
        check("GET / 返回首页", r.status == 200 and "Campus Agent" in html)
        with urllib.request.urlopen(BASE + "/static/app.js", timeout=10) as r:
            js = r.read().decode("utf-8")
        check("GET /static/app.js", r.status == 200 and "render" in js)
        with urllib.request.urlopen(BASE + "/static/app.css", timeout=10) as r:
            css = r.read().decode("utf-8")
        check("GET /static/app.css", r.status == 200 and "--navy" in css)

        st, d = get("/api/health")
        check("GET /api/health", d.get("ok") is True)

        st, h = get("/api/home")
        check("GET /api/home 有学生信息", bool(h["student"]["name"]) and bool(h["student"]["major"]))
        check("GET /api/home 周次有效", isinstance(h["week"], int) and h["week"] >= 1, str(h.get("week")))
        check("GET /api/home 今日/明日课程字段齐全",
              isinstance(h.get("today_courses"), list) and isinstance(h.get("tomorrow_courses"), list))
        prog = h.get("progress")
        check("GET /api/home 学业进度自洽",
              prog is None or (abs(prog["total_gap"] - round(sum(m["gap"] for m in prog["modules"]), 2)) < 1e-6),
              str(prog and prog.get("total_gap")))

        # 课表：不论哪一周，返回的每一节课都必须真的在这一周上（weeks 区间包含该周）
        if str(ROOT) not in sys.path:
            sys.path.insert(0, str(ROOT))
        from app.weeks import parse_weeks  # noqa: E402
        for w in sorted({1, h["week"], 5}):
            st, sc = get(f"/api/schedule?week={w}")
            total = sum(len(day["sessions"]) for day in sc["days"])
            all_in_week = all(w in parse_weeks(s["weeks"]) for day in sc["days"] for s in day["sessions"])
            check(f"GET /api/schedule 第{w}周筛选正确（{total} 节）",
                  sc["week"] == w and len(sc["days"]) == 7 and all_in_week and total >= 0,
                  str(total))

        st, g = get("/api/grades")
        check("GET /api/grades 有绩点", g["gpa"]["gpa"] is not None)
        check("GET /api/grades 未通过列表字段完整", all("name" in f for f in g["failed"]))

        st, p = get("/api/progress")
        sum_req = round(sum(m["required"] for m in p["modules"]), 2)
        sum_gap = round(sum(m["gap"] for m in p["modules"]), 2)
        check("GET /api/progress 总学分与模块自洽",
              p["has_plan"] and len(p["modules"]) > 0 and abs(sum_req - p["total_required"]) < 1e-6
              and abs(sum_gap - p["total_gap"]) < 1e-6,
              f"{p.get('total_required')}/{p.get('total_gap')}")
        check("GET /api/progress 未修明细可解析", isinstance(p.get("plan_todos"), list))

        st, dd = get("/api/ddl")
        valid_levels = {"urgent", "soon", "normal", "overdue"}
        check("GET /api/ddl 列表可用", isinstance(dd["items"], list)
              and all(x["level"] in valid_levels for x in dd["items"]), str(len(dd["items"])))

        st, ex = get("/api/exams")
        check("GET /api/exams 结构有效", isinstance(ex["items"], list)
              and all("course_name" in e and "exam_at" in e for e in ex["items"]))

        st, kbq = get("/api/kb/search?q=" + urllib.parse.quote("转专业需要什么条件"))
        check("GET /api/kb/search 命中条款", len(kbq["items"]) > 0 and bool(kbq["items"][0]["article_no"]))

        st, docs = get("/api/docs")
        check("GET /api/docs 制度文档 >= 28 份", len(docs["items"]) >= 28, str(len(docs["items"])))

        st, sv = get("/api/services")
        check("GET /api/services 有官方入口", len(sv["items"]) >= 5)

        st, src = get("/api/sources")
        allowed = {"ok", "unverified", "error", "disabled"}
        check("GET /api/sources 状态如实", len(src["sources"]) > 0
              and all(s["status"] in allowed for s in src["sources"]))

        st, a1 = post("/api/ask", {"q": "还差多少学分毕业"})
        check("POST /api/ask 毕业问题", a1["intent"] == "graduation" and "学分" in a1["answer"])

        st, a2 = post("/api/ask", {"q": "我下周三有什么课"})
        check("POST /api/ask 课表问题", a2["intent"] == "schedule" and "课" in a2["answer"])

        st, a3 = post("/api/ask", {"q": "转专业需要什么条件"})
        check("POST /api/ask 政策问题带引用",
              a3["intent"] == "policy" and len(a3.get("citations", [])) > 0)

        st, a4 = post("/api/ask", {"q": "量子纠缠与火箭发射"})
        check("POST /api/ask 无关问题会拒答", not a4.get("citations"))

        # toggling DDL（真实库里可能还没有待办；有才测 toggle，且测完恢复原状态）
        if dd["items"]:
            item = dd["items"][0]
            post(f"/api/ddl/{item['id']}/toggle", {"done": True})
            st, dd2 = get("/api/ddl")
            check("DDL 可标记完成", len(dd2["items"]) == len(dd["items"]) - 1)
            post(f"/api/ddl/{item['id']}/toggle", {"done": False})
            st, dd3 = get("/api/ddl")
            check("DDL 可恢复未完成", len(dd3["items"]) == len(dd["items"]))
        else:
            check("DDL 当前无待办，跳过 toggle（非失败）", True)

        with urllib.request.urlopen(BASE + "/api/export", timeout=10) as r:
            exp = json.loads(r.read().decode("utf-8"))
        check("GET /api/export 可导出", bool(exp["student"]["student_no"])
              and isinstance(exp["grades"], list))

    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except Exception:
            proc.kill()

    failed = [r for r in results if not r[0]]
    print(f"\n合计 {len(results)} 项，通过 {len(results) - len(failed)}，失败 {len(failed)}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
