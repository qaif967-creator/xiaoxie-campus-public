"""管理员 CLI HTTP 与令牌处理（T-016 / R-21，PRD 05 §7.2.5）。

令牌只放 HTTP 头 X-Admin-Token，绝不拼进 URL/body，绝不打印到 stdout/stderr。
HTTP 状态码 → 退出码统一映射：2xx 业务 ok → 0；401/403 → 3；400/409/413/422/429/5xx/网络失败 → 1。
"""
from __future__ import annotations

import getpass
import json
import os
import sys
import urllib.error
import urllib.request


def resolve_admin_token() -> str | None:
    """① env CAMPUS_ADMIN_TOKEN strip 非空即用；② TTY 时 getpass 不回显；③ 否则 None（调用方退出 3）。
    CAMPUS_ADMIN_NONINTERACTIVE=1 为自动化测试钩子：强制非交互，跳过 getpass（生产不设此变量）。"""
    tok = os.environ.get("CAMPUS_ADMIN_TOKEN", "").strip()
    if tok:
        return tok
    if os.environ.get("CAMPUS_ADMIN_NONINTERACTIVE") == "1":
        return None
    if sys.stdin.isatty():
        return getpass.getpass("请输入管理令牌（输入不回显）: ").strip() or None
    return None


def request_json(
    base_url: str,
    method: str,
    path: str,
    token: str,
    body: dict | None = None,
    timeout: float = 30.0,
) -> tuple[int, dict]:
    """发管理 API 请求，返回 (http_status, json_body)。网络失败返回 (0, {error...})。令牌只在头里。"""
    url = base_url.rstrip("/") + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("X-Admin-Token", token)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, {"error": {"code": "http_error", "message": raw[:200]}}
    except Exception as e:
        return 0, {"error": {"code": "network_error", "message": f"{type(e).__name__}"}}


def map_exit_code(status: int, payload: dict) -> int:
    """通用 HTTP → 退出码映射（业务 ok 非 False 的 2xx → 0）。"""
    if status in (401, 403):
        return 3
    if 200 <= status < 300:
        return 0 if payload.get("ok") is not False else 1
    return 1  # 400/409/413/422/429/5xx/0 网络失败


def clean_optional_none(obj: dict) -> dict:
    """POST 体里值为 None 的可选 string 键一律 pop（防服务端 str 严格校验 422）。"""
    return {k: v for k, v in obj.items() if v is not None}


def strip_sensitive(obj: dict, keep_code: bool = False) -> dict:
    """输出前剔除敏感键 code_sha256；非 create-invites 还剔除明文 code。"""
    out = dict(obj)
    out.pop("code_sha256", None)
    if not keep_code:
        out.pop("code", None)
    return out