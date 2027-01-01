"""令牌/邀请码生成、哈希、key_hint 与进程内滑动窗口限流（T-002 / R-08、R-21）。"""

from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timezone
import hashlib
import re
import secrets
import time
from typing import Any, Deque, Dict, Tuple

# 邀请码字符集：去掉易混的 0/O/1/I（PRD 05 §4.1 admin/invites）
INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_INVITE_CODE_RE = re.compile(r"^[A-Z0-9-]{4,64}$")


def utc_iso_fixed(moment: datetime | None = None) -> str:
    """定长 UTC ISO 时间串（秒级 +00:00 后缀），入库后可按字典序比较。"""
    dt = (moment or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return dt.replace(microsecond=0).isoformat()


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def gen_device_token() -> str:
    """生成设备令牌原文：仅在激活响应中返回一次，云端只存 SHA-256。"""
    return secrets.token_urlsafe(36)


def key_hint_of(token: str) -> str:
    """设备令牌提示掩码：只留末 4 位便于用户辨认。"""
    return token[-4:]


def gen_invite_code() -> str:
    """生成 XXXX-XXXX-XXXX 明文邀请码（仅创建响应返回一次）。"""
    body = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(12))
    return f"{body[:4]}-{body[4:8]}-{body[8:12]}"


def code_hint_of(code: str) -> str:
    """邀请码提示掩码：**** + 末 4 位，云端绝不存明文与完整哈希以外的信息。"""
    return "****" + code.replace("-", "")[-4:]


def normalize_invite_code(raw: str) -> str:
    return (raw or "").strip().upper()


def invite_code_format_ok(code: str) -> bool:
    return bool(_INVITE_CODE_RE.fullmatch(code)) and 4 <= len(code) <= 64


def get_client_ip(request: Any) -> str:
    """取客户端 IP：Nginx 场景信任 X-Forwarded-For 第一跳，否则回环/测试客户端地址。"""
    xff = request.headers.get("x-forwarded-for")
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first
    client = getattr(request, "client", None)
    return getattr(client, "host", None) or "unknown"


class RateLimiter:
    """进程内滑动窗口限流；生产环境并发上限由 Nginx limit_req/limit_conn 兜底。"""

    def __init__(self) -> None:
        self._hits: Dict[str, Deque[float]] = defaultdict(deque)

    def hit(self, key: str, limit: int, window_seconds: int) -> Tuple[bool, int]:
        """记录一次命中。返回 (是否放行, 被拒时的 retry_after_seconds)。"""
        now = time.monotonic()
        queue = self._hits[key]
        while queue and now - queue[0] >= window_seconds:
            queue.popleft()
        if len(queue) >= limit:
            retry_after = int(window_seconds - (now - queue[0])) + 1
            return False, max(retry_after, 1)
        queue.append(now)
        if len(self._hits) > 4096:  # 防御极端键数量增长
            self._hits.clear()
        return True, 0
