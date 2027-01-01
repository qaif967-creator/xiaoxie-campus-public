"""公开制度/通知采集草稿脱敏与凭证一票否决（T-016 / R-10、R-16，PRD 05 §7.2.4）。

收录的公开 text/summary 自动脱敏（手机号/身份证）；最终草稿序列化全文跑凭证模式与本人姓名学号检测，
命中任意一项 precheck_errors 非空、禁止发布。纯函数，可单测。
"""
from __future__ import annotations

import json
import re

RE_PHONE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
RE_ID_CARD = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")

CRED_PATTERNS = [
    re.compile(r"CASTGC\s*[=:]"),
    re.compile(r"JSESSIONID\s*[=:]"),
    re.compile(r"ST-\d{2,}-"),
    re.compile(r"sk-[A-Za-z0-9]{16,}"),
]


def sanitize_public_text(text: str) -> tuple[str, int]:
    """公开文本脱敏：手机号→[联系方式见学校官网]、身份证→[证件号]。返回 (清洗后文本, 替换次数)。"""
    count = 0
    t, n1 = RE_PHONE.subn("[联系方式见学校官网]", text)
    t, n2 = RE_ID_CARD.subn("[证件号]", t)
    count = n1 + n2
    return t, count


def credential_veto(serialized: str, real_name: str = "", real_no: str = "") -> list[str]:
    """草稿全文凭证/本人信息检测，命中返回错误列表（非空即禁止发布）。"""
    errors: list[str] = []
    for pat in CRED_PATTERNS:
        if pat.search(serialized):
            errors.append(f"credential_pattern:{pat.pattern}")
    if real_name and len(real_name) >= 2 and real_name in serialized:
        errors.append("real_name_leak")
    if real_no and real_no in serialized:
        errors.append("real_student_no_leak")
    return errors


def precheck_draft(draft: dict, real_name: str = "", real_no: str = "") -> list[str]:
    """发布前预检：脱敏统计 + 凭证一票否决。返回 precheck_errors（空即可发布）。"""
    errors: list[str] = []
    serialized = json.dumps(draft, ensure_ascii=False)
    errors.extend(credential_veto(serialized, real_name, real_no))
    return errors