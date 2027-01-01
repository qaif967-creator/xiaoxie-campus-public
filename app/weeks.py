"""课表周次解析。

教务系统里的周次写法非常乱：1-16周、1-8周、单周、双周、1-16周(单)、4-18周……
统一在这里解析成 int 列表，其他模块只认 int 列表。
"""
from __future__ import annotations

import re
from datetime import date, timedelta

WEEK_MAX = 30

_SPLIT_RE = re.compile(r"[,;、，]")
_RANGE_RE = re.compile(r"^(\d+)\s*[-–—~]\s*(\d+)$")
_NUM_RE = re.compile(r"^\d+$")


def parse_weeks(expr: str | None) -> list[int]:
    """把教务系统的周次写法转成周次列表（升序、去重）。

    >>> parse_weeks("1-16周")
    [1, 2, ..., 16]
    >>> parse_weeks("1-16周(单)")
    [1, 3, 5, ..., 15]
    """
    if not expr:
        return []
    s = str(expr)
    s = s.replace(" ", "").replace("－", "-").replace("—", "-").replace("–", "-")
    s = s.replace("周", "").replace("第", "").replace("（", "(").replace("）", ")")

    parity = None
    if "(单)" in s or "单周" in s:
        parity, s = "odd", s.replace("(单)", "").replace("单周", "")
    elif "(双)" in s or "双周" in s:
        parity, s = "even", s.replace("(双)", "").replace("双周", "")

    weeks: set[int] = set()
    for part in _SPLIT_RE.split(s):
        if not part:
            continue
        m = _RANGE_RE.match(part)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            lo, hi = min(a, b), max(a, b)
            hi = min(hi, WEEK_MAX)
            for w in range(lo, hi + 1):
                if 1 <= w <= WEEK_MAX:
                    weeks.add(w)
            continue
        if _NUM_RE.match(part):
            n = int(part)
            if 1 <= n <= WEEK_MAX:
                weeks.add(n)

    if parity == "odd":
        weeks = {w for w in weeks if w % 2 == 1}
    elif parity == "even":
        weeks = {w for w in weeks if w % 2 == 0}
    return sorted(weeks)


def week_of_date(start_date: date, target: date) -> int:
    """学期第 1 周的周一 = start_date；返回 target 属于第几周（至少为 1）。"""
    delta = (target - start_date).days
    return max(1, delta // 7 + 1)


def monday_of_week(start_date: date, week: int) -> date:
    return start_date + timedelta(days=(week - 1) * 7)


def weekday_cn(n: int) -> str:
    return ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"][n if 1 <= n <= 7 else 0]


def period_text() -> dict[int, str]:
    return {
        1: "第 1 节", 2: "第 2 节", 3: "第 3 节", 4: "第 4 节",
        5: "第 5 节", 6: "第 6 节", 7: "第 7 节", 8: "第 8 节",
        9: "第 9 节", 10: "第 10 节", 11: "第 11 节", 12: "第 12 节",
    }
