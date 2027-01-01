"""云端设备激活、邀请码核销、Bearer 令牌签发与校验（T-002 / R-08、R-21）。

安全要点：
  * 云端只存 token_sha256 与 key_hint，原文仅激活响应返回一次；
  * 邀请码原子核销：BEGIN IMMEDIATE 写锁内 UPDATE ... rowcount==1 才算核销成功；
  * IP 限流（RISK-09）：正式模式 5 次/10 分钟，内测自动激活 60 次/10 分钟；
  * platform 传 cloud_admin 一律拒绝 invalid_params。
"""

from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import sqlite3
import uuid
from typing import Any

from cloud.config import Settings
from cloud.db import write_transaction
from cloud.protocol import CloudError
from cloud.quota import get_used_today, quota_reset_at_iso
from cloud.security import (
    RateLimiter,
    code_hint_of,
    gen_device_token,
    gen_invite_code,
    get_client_ip,
    invite_code_format_ok,
    key_hint_of,
    normalize_invite_code,
    sha256_hex,
    utc_iso_fixed,
)

_TOKEN_TTL_DAYS = 180  # RISK-21
ACTIVATE_LIMIT_OFFICIAL = (5, 600)     # 正式模式：5 次 / 10 分钟
ACTIVATE_LIMIT_TRIAL = (60, 600)       # 内测自动激活：60 次 / 10 分钟

INVITE_INVALID_MESSAGE = "邀请码无效或已失效，请核对后重试"

ACTIVATE_RATE_LIMITER = RateLimiter()

# ---- turn_token 防伪令牌（T-003 / PRD 05 §5.4 第 6 条，跨 worker 无状态校验） ----

_TURN_TOKEN_LABEL = b"campus-agent-turn-token-v1"


def turn_hmac_secret(admin_token: str) -> bytes:
    """派生密钥：HMAC_SHA256(key=CAMPUS_ADMIN_TOKEN, msg=b"campus-agent-turn-token-v1")。"""
    return hmac.new(
        admin_token.encode("utf-8"), _TURN_TOKEN_LABEL, hashlib.sha256
    ).digest()


def make_turn_token(
    admin_token: str, account_id: str, turn_id: str, usage_date: str
) -> str:
    """签发 turn_token：payload = account_id.turn_id.UTC+8 当日日期，URL-safe Base64 无 = 后缀。"""
    payload = f"{account_id}.{turn_id}.{usage_date}".encode("utf-8")
    digest = hmac.new(turn_hmac_secret(admin_token), payload, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def verify_turn_token(
    token: str,
    admin_token: str,
    account_id: str,
    turn_id: str,
    today: str,
    yesterday: str,
) -> bool:
    """常量时间校验今/昨两日 payload 之一匹配即通过（跨零点续传容差窗口）。"""
    if not isinstance(token, str) or len(token) != 43:
        return False
    secret = turn_hmac_secret(admin_token)
    for usage_date in (today, yesterday):
        payload = f"{account_id}.{turn_id}.{usage_date}".encode("utf-8")
        expected = (
            base64.urlsafe_b64encode(
                hmac.new(secret, payload, hashlib.sha256).digest()
            )
            .decode("ascii")
            .rstrip("=")
        )
        if hmac.compare_digest(token, expected):
            return True
    return False


_DEVICE_NAME_MAX = 100
_PLATFORMS = ("android", "ios", "web_pwa")
_SAFE_STR_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def activate_rate_limit(request: Any, invite_required: bool) -> None:
    """激活接口 IP 限流（RISK-09），超出抛 CloudError(429, rate_limited)。"""
    limit, window = ACTIVATE_LIMIT_OFFICIAL if invite_required else ACTIVATE_LIMIT_TRIAL
    key = f"activate:{get_client_ip(request)}"
    allowed, retry_after = ACTIVATE_RATE_LIMITER.hit(key, limit, window)
    if not allowed:
        raise CloudError(
            status_code=429,
            code="rate_limited",
            message="请求太频繁，请稍后再试",
            retry_after_seconds=retry_after,
        )


def validate_activate_params(payload: dict[str, Any]) -> tuple[str | None, str, str]:
    """校验激活请求体，返回 (normalized_invite_code_or_None, device_name, platform)。"""
    raw_invite = payload.get("invite_code")
    if raw_invite is not None and not isinstance(raw_invite, str):
        raise CloudError(400, "invalid_params", "invite_code 必须为字符串")

    invite_code: str | None = None
    if raw_invite is not None and raw_invite.strip():
        invite_code = normalize_invite_code(raw_invite)
        if not invite_code_format_ok(invite_code):
            raise CloudError(400, "invalid_params", "邀请码格式不合法")

    device_name = payload.get("device_name")
    if not isinstance(device_name, str) or not (1 <= len(device_name.strip()) <= _DEVICE_NAME_MAX):
        raise CloudError(400, "invalid_params", "device_name 必填且长度为 1..100 字符")

    platform = payload.get("platform")
    if not isinstance(platform, str) or platform not in _PLATFORMS:
        if platform == "cloud_admin":
            raise CloudError(400, "invalid_params", "platform 不能为 cloud_admin")
        raise CloudError(400, "invalid_params", "platform 必须是 android/ios/web_pwa 之一")

    return invite_code, device_name.strip(), platform


def _next_token_expires_iso(moment: datetime | None = None) -> str:
    dt = (moment or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return utc_iso_fixed(dt + timedelta(days=_TOKEN_TTL_DAYS))


def redeem_invite(
    conn: sqlite3.Connection,
    invite_code: str,
    now_iso: str,
) -> str:
    """原子核销邀请码（PRD 05 §4.1 原子核销 SQL），返回 invite_id。

    不存在 / 已过期 / 次数用尽 / 已撤销统一 401 invite_invalid，不区分具体原因。
    """
    code_hash = sha256_hex(invite_code)
    with write_transaction(conn):
        row = conn.execute(
            "SELECT invite_id FROM cloud_invites WHERE code_sha256 = ?",
            (code_hash,),
        ).fetchone()
        if row is None:
            raise CloudError(401, "invite_invalid", INVITE_INVALID_MESSAGE)
        invite_id = row["invite_id"]
        cur = conn.execute(
            "UPDATE cloud_invites SET used_count = used_count + 1 "
            "WHERE invite_id = ? AND revoked_at IS NULL "
            "AND used_count < max_uses AND expires_at > ?",
            (invite_id, now_iso),
        )
        if cur.rowcount != 1:
            raise CloudError(401, "invite_invalid", INVITE_INVALID_MESSAGE)
    return invite_id


def activate_device(
    conn: sqlite3.Connection,
    settings: Settings,
    invite_code: str | None,
    device_name: str,
    platform: str,
) -> dict[str, Any]:
    """激活设备并签发令牌，返回激活响应体（PRD 05 §4.1 auth/activate）。"""
    now_dt = datetime.now(timezone.utc)
    now_iso = utc_iso_fixed(now_dt)

    invite_id: str | None = None
    if settings.invite_required:
        if not invite_code:
            raise CloudError(401, "invite_invalid", INVITE_INVALID_MESSAGE)
        invite_id = redeem_invite(conn, invite_code, now_iso)
    elif invite_code:
        # 内测阶段也接受提供了合法邀请码的激活（记 invite_id 便于追溯）
        invite_id = redeem_invite(conn, invite_code, now_iso)

    token = gen_device_token()
    token_hash = sha256_hex(token)
    account_id = str(uuid.uuid4())
    device_id = str(uuid.uuid4())
    token_expires_at = _next_token_expires_iso(now_dt)

    with write_transaction(conn):
        conn.execute(
            "INSERT INTO cloud_accounts "
            "(account_id, invite_id, auth_state, quota_daily, last_seen_at, created_at) "
            "VALUES (?, ?, 'active', ?, ?, ?)",
            (account_id, invite_id, settings.quota_daily_default, now_iso, now_iso),
        )
        conn.execute(
            "INSERT INTO cloud_devices "
            "(device_id, account_id, token_sha256, key_hint, device_name, platform, "
            " status, token_expires_at, last_seen_at, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)",
            (
                device_id,
                account_id,
                token_hash,
                key_hint_of(token),
                device_name,
                platform,
                token_expires_at,
                now_iso,
                now_iso,
            ),
        )

    used_today = get_used_today(conn, account_id)
    return {
        "account_id": account_id,
        "device_id": device_id,
        "device_token": token,
        "token_type": "Bearer",
        "token_expires_at": token_expires_at,
        "auth_state": "active",
        "quota_daily": settings.quota_daily_default,
        "quota_used_today": used_today,
        "quota_reset_at": quota_reset_at_iso(),
        "kb_version": int(
            conn.execute(
                "SELECT COALESCE(MAX(version), 0) AS v FROM cloud_kb_packs"
            ).fetchone()["v"]
        ),
    }


def require_device(
    conn: sqlite3.Connection,
    authorization_header: str | None,
) -> dict[str, Any]:
    """校验 Authorization: Bearer <token>，返回设备行（含 account 行所需字段）。

    未带令牌/令牌未知 → 401 unauthorized；令牌/账号/邀请被吊销 → 401 invite_revoked；
    令牌过期 → 401 unauthorized（客户端按过期处理重新激活）。
    """
    if not authorization_header or not authorization_header.startswith("Bearer "):
        raise CloudError(401, "unauthorized", "缺少有效的 Bearer 令牌")
    token = authorization_header[len("Bearer "):].strip()
    if not token:
        raise CloudError(401, "unauthorized", "缺少有效的 Bearer 令牌")

    token_hash = sha256_hex(token)
    row = conn.execute(
        "SELECT d.device_id, d.account_id, d.status AS device_status, "
        "d.token_expires_at, a.auth_state AS account_state, a.invite_id, "
        "a.quota_daily, i.revoked_at AS invite_revoked_at "
        "FROM cloud_devices d "
        "JOIN cloud_accounts a ON a.account_id = d.account_id "
        "LEFT JOIN cloud_invites i ON i.invite_id = a.invite_id "
        "WHERE d.token_sha256 = ?",
        (token_hash,),
    ).fetchone()
    if row is None:
        raise CloudError(401, "unauthorized", "令牌无效或已过期，请重新激活")

    now_iso = utc_iso_fixed()
    if row["device_status"] != "active":
        raise CloudError(401, "invite_revoked", "设备已被解绑或吊销")
    if row["account_state"] != "active":
        raise CloudError(401, "invite_revoked", "账号已被封禁")
    if row["invite_revoked_at"] is not None:
        raise CloudError(401, "invite_revoked", "邀请码已被撤销")
    if row["token_expires_at"] <= now_iso:
        raise CloudError(401, "unauthorized", "令牌已过期，请重新激活")

    return dict(row)


def touch_device(conn: sqlite3.Connection, device_id: str, account_id: str) -> None:
    """更新设备与账号的最后活跃时间（失败不阻断主流程）。"""
    try:
        now_iso = utc_iso_fixed()
        with write_transaction(conn):
            conn.execute(
                "UPDATE cloud_devices SET last_seen_at = ? WHERE device_id = ?",
                (now_iso, device_id),
            )
            conn.execute(
                "UPDATE cloud_accounts SET last_seen_at = ? WHERE account_id = ?",
                (now_iso, account_id),
            )
    except Exception:
        pass


def revoke_current_device(conn: sqlite3.Connection, device_id: str) -> None:
    """解绑当前设备：吊销令牌（R-21 / auth/unbind）。"""
    now_iso = utc_iso_fixed()
    with write_transaction(conn):
        conn.execute(
            "UPDATE cloud_devices SET status = 'revoked', revoked_at = ? "
            "WHERE device_id = ?",
            (now_iso, device_id),
        )
