"""Campus Agent 云端 FastAPI 入口（回环 127.0.0.1:8011，由 Nginx 反代）。"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import logging
import time
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

import hmac

from cloud import model_gateway
from cloud.adapters import (
    adapter_manifest,
    adapter_package,
    publish_adapters,
)
from cloud.auth import (
    activate_device,
    activate_rate_limit,
    make_turn_token,
    require_device,
    revoke_current_device,
    touch_device,
    validate_activate_params,
    verify_turn_token,
)
from cloud.config import Settings, load_settings
from cloud.db import connect, get_kb_version, init_db
from cloud.kb import kb_manifest, kb_search, kb_sync, publish_kb
from cloud.protocol import CloudError, error_envelope
from cloud.quota import (
    consume_chat_turn,
    get_used_today,
    quota_reset_at_iso,
    usage_date_str,
    utc8_now,
)
from cloud.security import get_client_ip, sha256_hex, utc_iso_fixed
from pydantic import BaseModel, Field


class ActivateBody(BaseModel):
    """激活请求体（PRD 05 §4.1 auth/activate）。"""

    invite_code: str | None = None
    device_name: str
    platform: str


class UnbindBody(BaseModel):
    """解绑请求体（PRD 05 §4.1 auth/unbind）。"""

    reason: str | None = Field(default=None, max_length=100)


def _error_envelope(
    code: str,
    message: str,
    retry_after_seconds: int | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "error": {
            "code": code,
            "message": message,
            "retry_after_seconds": retry_after_seconds,
            "details": details,
        }
    }


def create_app(settings: Settings | None = None) -> FastAPI:
    """创建云端 FastAPI 应用实例；测试环境应显式传入隔离后的 Settings。"""
    resolved_settings = settings if settings is not None else load_settings()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        init_db(resolved_settings.cloud_db_path, settings=resolved_settings)
        yield

    application = FastAPI(
        title="Campus Agent Cloud",
        version=resolved_settings.app_version,
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings

    if resolved_settings.cors_origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=list(resolved_settings.cors_origins),
            allow_credentials=False,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    @application.exception_handler(StarletteHTTPException)
    async def http_exception_handler(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        if exc.status_code == 404:
            message = "请求的接口不存在"
        elif isinstance(exc.detail, str) and exc.detail:
            message = exc.detail
        else:
            message = "请求处理失败"
        return JSONResponse(
            status_code=exc.status_code,
            content=_error_envelope(code="invalid_params", message=message),
        )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        invalid_fields: list[str] = []
        for err in exc.errors()[:20]:
            loc = err.get("loc", ())
            field_path = ".".join(str(part) for part in loc if part != "body")
            if field_path:
                invalid_fields.append(field_path)
        return JSONResponse(
            status_code=400,
            content=_error_envelope(
                code="invalid_params",
                message="请求参数校验失败",
                details={"reason": "schema_invalid", "invalid_fields": invalid_fields},
            ),
        )

    @application.exception_handler(CloudError)
    async def cloud_error_handler(_request: Request, exc: CloudError) -> JSONResponse:
        headers = {}
        if exc.retry_after_seconds:
            headers["Retry-After"] = str(exc.retry_after_seconds)
        return JSONResponse(
            status_code=exc.status_code, content=exc.envelope(), headers=headers
        )

    @application.get("/api/v1/health")
    def health() -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            kb_version = get_kb_version(conn)
        finally:
            conn.close()
        return {
            "ok": True,
            "service": "campus-agent-cloud",
            "version": resolved_settings.app_version,
            "kb_version": kb_version,
            "time": datetime.now(timezone.utc).isoformat(),
            "min_app_version": resolved_settings.min_app_version,
            "android_apk_url": resolved_settings.android_apk_url,
        }

    # ---------------- auth（T-002 / R-08、R-21） ----------------

    @application.post("/api/v1/auth/activate")
    def auth_activate(body: ActivateBody, request: Request) -> dict[str, Any]:
        activate_rate_limit(request, resolved_settings.invite_required)
        invite_code, device_name, platform = validate_activate_params(
            body.model_dump()
        )
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            return activate_device(
                conn, resolved_settings, invite_code, device_name, platform
            )
        finally:
            conn.close()

    def _bearer(request: Request) -> str | None:
        return request.headers.get("authorization")

    @application.get("/api/v1/auth/status")
    def auth_status(request: Request) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            dev = require_device(conn, _bearer(request))
            touch_device(conn, dev["device_id"], dev["account_id"])
            used = get_used_today(conn, dev["account_id"])
            from cloud.db import get_kb_version as _gkv

            kb_version = _gkv(conn)
            return {
                "account_id": dev["account_id"],
                "device_id": dev["device_id"],
                "auth_state": "active",
                "quota_daily": int(dev["quota_daily"]),
                "quota_used_today": used,
                "quota_reset_at": quota_reset_at_iso(),
                "token_expires_at": dev["token_expires_at"],
                "kb_version": kb_version,
                "server_time": utc_iso_fixed(),
            }
        finally:
            conn.close()

    @application.post("/api/v1/auth/unbind")
    def auth_unbind(body: UnbindBody, request: Request) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            dev = require_device(conn, _bearer(request))
            revoke_current_device(conn, dev["device_id"])
            return {
                "ok": True,
                "device_id": dev["device_id"],
                "auth_state": "anonymous",
                "local_data_preserved": True,
            }
        finally:
            conn.close()

    # ---------------- kb 与 adapters（T-004 / R-10、R-11、R-16） ----------------

    def _require_admin(request: Request) -> None:
        """管理接口鉴权：X-Admin-Token 校验；普通设备令牌访问一律 401/403（AC-16）。"""
        bearer = request.headers.get("authorization") or ""
        token = request.headers.get("x-admin-token") or ""
        if bearer.startswith("Bearer ") and not token:
            raise CloudError(403, "forbidden", "普通设备令牌无权访问管理接口")
        if not token or not hmac.compare_digest(token, resolved_settings.admin_token):
            raise CloudError(401, "unauthorized", "缺少或错误的 X-Admin-Token")

    @application.post("/api/v1/admin/kb/publish")
    async def admin_kb_publish(request: Request) -> dict[str, Any]:
        _require_admin(request)
        try:
            payload = await request.json()
        except Exception:
            raise CloudError(400, "invalid_params", "请求体必须为合法 JSON")
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            return publish_kb(conn, payload)
        finally:
            conn.close()

    @application.post("/api/v1/admin/adapters/publish")
    async def admin_adapters_publish(request: Request) -> dict[str, Any]:
        _require_admin(request)
        try:
            payload = await request.json()
        except Exception:
            raise CloudError(400, "invalid_params", "请求体必须为合法 JSON")
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            return publish_adapters(conn, resolved_settings, payload)
        finally:
            conn.close()

    @application.get("/api/v1/kb/manifest")
    def kb_manifest_route(request: Request) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            require_device(conn, _bearer(request))
            return kb_manifest(conn)
        finally:
            conn.close()

    @application.get("/api/v1/kb/sync")
    def kb_sync_route(request: Request, since_version: int = 0) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            require_device(conn, _bearer(request))
            return kb_sync(conn, since_version)
        finally:
            conn.close()

    @application.get("/api/v1/kb/search")
    def kb_search_route(request: Request, q: str = "", limit: int = 8) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            require_device(conn, _bearer(request))
            return kb_search(conn, q, limit)
        finally:
            conn.close()

    @application.get("/api/v1/adapters/manifest")
    def adapters_manifest_route(request: Request) -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            require_device(conn, _bearer(request))
            return adapter_manifest(conn)
        finally:
            conn.close()

    @application.get("/api/v1/adapters/package")
    def adapters_package_route(request: Request, version: str = "") -> dict[str, Any]:
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            require_device(conn, _bearer(request))
            return adapter_package(conn, version)
        finally:
            conn.close()

    # ---------------- agent/chat（T-003 / R-09、R-13、R-22） ----------------

    _CHAT_ACCESS_LOG = logging.getLogger("campus.cloud.access")
    _CHAT_ACCESS_LOG.setLevel(logging.INFO)

    @application.post("/api/v1/agent/chat")
    async def agent_chat(request: Request) -> StreamingResponse:
        started = time.monotonic()
        body_bytes = await request.body()
        if len(body_bytes) > model_gateway.MAX_BODY_BYTES:
            raise CloudError(
                413,
                "payload_too_large",
                "请求体超过 64KB 上限，请精简后重试",
                details={"reason": "payload_too_large"},
            )
        conn = connect(resolved_settings.cloud_db_path, settings=resolved_settings)
        try:
            auth_header = _bearer(request)
            dev = require_device(conn, auth_header)
            parsed = model_gateway.validate_chat_body(body_bytes)
            raw_token = (auth_header or "")[7:].strip()
            bucket = sha256_hex(raw_token)[:16]
            if parsed["tool_results"]:
                allowed, retry_after = model_gateway.CHAT_RATE_LIMITER.hit(
                    f"chatcont:{bucket}", model_gateway.CHAT_CONT_RPM, 60
                )
                if not allowed:
                    raise CloudError(
                        429,
                        "rate_limited",
                        "请求太频繁，请稍后再试",
                        retry_after_seconds=retry_after,
                    )
                today = usage_date_str()
                yesterday = (utc8_now() - timedelta(days=1)).strftime("%Y-%m-%d")
                if not verify_turn_token(
                    parsed.get("turn_token") or "",
                    resolved_settings.admin_token,
                    dev["account_id"],
                    parsed["turn_id"],
                    today,
                    yesterday,
                ):
                    raise CloudError(
                        400,
                        "invalid_params",
                        "续传令牌无效，请重新提问",
                        details={"reason": "turn_token_invalid"},
                    )
                turn_token = parsed["turn_token"]
            else:
                allowed, retry_after = model_gateway.CHAT_RATE_LIMITER.hit(
                    f"chatfirst:{bucket}", model_gateway.CHAT_FIRST_RPM, 60
                )
                if not allowed:
                    raise CloudError(
                        429,
                        "rate_limited",
                        "请求太频繁，请稍后再试",
                        retry_after_seconds=retry_after,
                    )
                turn_token = make_turn_token(
                    resolved_settings.admin_token,
                    dev["account_id"],
                    parsed["turn_id"],
                    usage_date_str(),
                )
                consume_chat_turn(
                    conn, dev["account_id"], int(dev["quota_daily"]), parsed["turn_id"]
                )
            touch_device(conn, dev["device_id"], dev["account_id"])
            if model_gateway.SSE_SEMAPHORE.locked():
                raise CloudError(
                    429,
                    "rate_limited",
                    "当前 AI 对话并发已达上限，请稍后再试",
                    retry_after_seconds=5,
                )
        except Exception:
            conn.close()
            raise
        # R-22：访问日志只记路径模板、设备令牌哈希前 8 位与耗时，绝不记对话正文与 Authorization 头
        _CHAT_ACCESS_LOG.info(
            "chat access path=/api/v1/agent/chat device=%s tool_results=%d duration_ms=%d",
            sha256_hex(raw_token)[:8],
            len(parsed["tool_results"]),
            int((time.monotonic() - started) * 1000),
        )
        return StreamingResponse(
            model_gateway.run_chat_turn(
                conn, resolved_settings, dev, parsed, turn_token, request
            ),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    return application


app = create_app()
