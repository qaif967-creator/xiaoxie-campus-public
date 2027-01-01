"""云端 HTTP 错误信封与统一业务异常（PRD 05 §4.1 契约）。"""

from __future__ import annotations

from typing import Any


def error_envelope(
    code: str,
    message: str,
    retry_after_seconds: int | None = None,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """按 §4.1 契约构造 {error: {code, message, retry_after_seconds, details}} 信封。"""
    return {
        "error": {
            "code": code,
            "message": message,
            "retry_after_seconds": retry_after_seconds,
            "details": details,
        }
    }


class CloudError(Exception):
    """业务错误：路由层由统一异常处理器转为对应状态码的 JSON 错误信封。"""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        retry_after_seconds: int | None = None,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retry_after_seconds = retry_after_seconds
        self.details = details

    def envelope(self) -> dict[str, Any]:
        return error_envelope(
            self.code, self.message, self.retry_after_seconds, self.details
        )
