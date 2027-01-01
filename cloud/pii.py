"""云端第二道 PII 防线（T-003 / R-13，PRD 06 §4.2 规则 3~7 + 凭证键名一票否决）。

执行顺序固定：先特殊后通用、先长后短——身份证 → 手机号 → 邮箱 → 超长数字 → 凭证票据。
云端不带本机 students 表，故只执行规则 3~7（规则 1/2 本人姓名学号由手机出站前完成）。
"""

from __future__ import annotations

import re

PLACE_ID = "[证件号]"
PLACE_PHONE = "[手机号]"
PLACE_EMAIL = "[邮箱]"
PLACE_LONG = "[长编号]"
PLACE_CRED = "[凭证已移除]"

# 规则 3：通用身份证号（放在手机号规则之前，避免 18 位号码前 11 位被截成手机号）
RE_ID_CARD = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")
# 规则 4：通用手机号（边界断言防止把 13 位时间戳或更长数字截一段误伤）
RE_PHONE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
# 规则 5：邮箱地址
RE_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
# 规则 6：超长连续数字（只兜底 12 位及以上；不设 10 位通用脱敏，保住 10 位课程代码可读性）
RE_LONG_NUM = re.compile(r"(?<!\d)\d{12,}(?!\d)")
# 规则 7：会话与票据凭证
RE_CRED_TOKEN = re.compile(
    r'(?:CASTGC|JSESSIONID|SESSION|Authorization|device_token|ticket)\s*[=:]\s*[^\s;,\x22\x27]+'
    r'|ST-\d{2,}-[A-Za-z0-9_-]+'
)
# 原始凭证模式检测（未被规则 7 清理即整单拒绝转发，AC-13）
RAW_CRED_RE = re.compile(r"CASTGC\s*[=:]|Bearer\s+[A-Za-z0-9._\-]{8,}")

# 凭证类键名一票否决（client_context / tool_results 内出现即 400，不区分大小写）
FORBIDDEN_KEYS = frozenset({"cookie", "cookies", "castgc", "password", "student_password"})


def scrub_text(text: str) -> str:
    """对单个字符串依次应用规则 3~7，返回脱敏后的文本。"""
    t = RE_ID_CARD.sub(PLACE_ID, text)
    t = RE_PHONE.sub(PLACE_PHONE, t)
    t = RE_EMAIL.sub(PLACE_EMAIL, t)
    t = RE_LONG_NUM.sub(PLACE_LONG, t)
    t = RE_CRED_TOKEN.sub(PLACE_CRED, t)
    return t


def scrub_any(obj):
    """递归遍历 dict/list，替换所有字符串值（键名不变）。"""
    if isinstance(obj, str):
        return scrub_text(obj)
    if isinstance(obj, dict):
        return {k: scrub_any(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [scrub_any(v) for v in obj]
    return obj


def find_forbidden_keys(obj) -> list[str]:
    """递归收集对象内所有命中凭证类黑名单的键名（不区分大小写）。"""
    hits: list[str] = []

    def walk(node) -> None:
        if isinstance(node, dict):
            for k, v in node.items():
                if isinstance(k, str) and k.lower() in FORBIDDEN_KEYS:
                    hits.append(k)
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(obj)
    return hits


def raw_credential_hit(strings: list[str]) -> bool:
    """输入字符串中含未清理的原始 CASTGC=/Bearer 头模式即拒绝转发。"""
    return any(RAW_CRED_RE.search(s) for s in strings)
