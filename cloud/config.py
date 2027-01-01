"""云端服务配置加载与启动安全自检。"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
import os
from pathlib import Path
import re
from urllib.parse import urlparse

DEFAULT_MODEL_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_MODEL_NAME = "qwen-plus"
DEFAULT_MODEL_FALLBACK_NAME = "qwen-turbo"
DEFAULT_QUOTA_DAILY = "20"
DEFAULT_CLOUD_DB_PATH = "/opt/campus-agent/cloud/data/cloud.db"
DEFAULT_MIN_APP_VERSION = "1.0.0"

_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "0.0.0.0", "::1"})
_MODEL_NAME_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
_SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")
_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
_REPO_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    """云端服务不可变运行时配置。"""

    model_base_url: str
    model_api_key: str
    model_name: str
    model_fallback_name: str
    admin_token: str
    quota_daily_default: int
    cloud_db_path: Path
    adapter_public_key_hex: str
    cors_origins: tuple[str, ...]
    min_app_version: str
    android_apk_url: str | None
    invite_required: bool
    allow_insecure_model_url: bool
    app_version: str = "1.0.0"


def _validate_model_base_url(raw_url: str, allow_insecure: bool) -> str:
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    scheme = parsed.scheme.lower()
    hostname = (parsed.hostname or "").lower()

    if not allow_insecure:
        if scheme != "https" or not hostname or hostname in _LOOPBACK_HOSTS:
            raise RuntimeError(
                "CAMPUS_MODEL_BASE_URL 必须使用 https 协议且禁止指向回环地址"
            )
        return cleaned

    is_valid_https = scheme == "https" and bool(hostname) and hostname not in _LOOPBACK_HOSTS
    is_valid_local_mock = (
        scheme == "http" and hostname == "127.0.0.1" and parsed.port is not None
    )
    if not (is_valid_https or is_valid_local_mock):
        raise RuntimeError(
            "测试模式下 CAMPUS_MODEL_BASE_URL 仅允许合法 https 地址或 http://127.0.0.1:<port>"
        )
    return cleaned


def _validate_model_name(env_key: str, raw_name: str) -> str:
    cleaned = raw_name.strip()
    if not _MODEL_NAME_RE.fullmatch(cleaned):
        raise RuntimeError(
            f"{env_key} 格式不合法，必须为 1 到 64 位且仅含字母、数字、点、下划线或连字符"
        )
    return cleaned


def _validate_admin_token(raw_token: str) -> str:
    cleaned = raw_token.strip()
    if len(cleaned) < 32:
        raise RuntimeError("CAMPUS_ADMIN_TOKEN 缺失或长度不足 32 位，拒绝启动")
    return cleaned


def _validate_quota_daily(raw_quota: str) -> int:
    cleaned = raw_quota.strip()
    try:
        value = int(cleaned)
    except ValueError as exc:
        raise RuntimeError("QUOTA_DAILY_DEFAULT 必须为 1 到 1000 之间的整数") from exc
    if not (1 <= value <= 1000):
        raise RuntimeError("QUOTA_DAILY_DEFAULT 超出允许范围（1..1000）")
    return value


def _validate_cloud_db_path(raw_path: str) -> Path:
    cleaned = raw_path.strip() or DEFAULT_CLOUD_DB_PATH
    resolved = Path(cleaned).expanduser().resolve()

    legacy_repo_db = (_REPO_ROOT / "data" / "campus.db").resolve()
    legacy_server_db = Path("/opt/campus-agent/current/data/campus.db").resolve()
    job_auto_root = Path("/opt/job-auto").resolve()

    raw_posix = cleaned.replace("\\", "/").rstrip("/")
    is_forbidden = (
        resolved == legacy_repo_db
        or resolved == legacy_server_db
        or resolved == job_auto_root
        or resolved.is_relative_to(job_auto_root)
        or raw_posix == "/opt/campus-agent/current/data/campus.db"
        or raw_posix == "/opt/job-auto"
        or raw_posix.startswith("/opt/job-auto/")
    )
    if is_forbidden:
        raise RuntimeError(
            "CLOUD_DB_PATH 指向受保护的旧本地数据库或隔离目录，拒绝启动"
        )
    return resolved


def _validate_cors_origins(raw_origins: str) -> tuple[str, ...]:
    origins = tuple(item.strip() for item in raw_origins.split(",") if item.strip())
    if "*" in origins:
        raise RuntimeError("CAMPUS_CORS_ORIGINS 禁止包含通配符 *，拒绝启动")
    return origins


def _parse_min_app_version(raw_version: str) -> str:
    cleaned = raw_version.strip()
    if _SEMVER_RE.fullmatch(cleaned):
        return cleaned
    return DEFAULT_MIN_APP_VERSION


def _parse_android_apk_url(raw_url: str) -> str | None:
    cleaned = raw_url.strip()
    if not cleaned:
        return None
    if not cleaned.startswith("https://"):
        return None
    parsed = urlparse(cleaned)
    hostname = (parsed.hostname or "").lower()
    if parsed.scheme.lower() != "https" or not hostname or hostname == "43.136.53.73":
        return None
    return cleaned


def _validate_adapter_public_key_hex(raw_hex: str) -> str:
    cleaned = raw_hex.strip()
    if cleaned and not _HEX64_RE.fullmatch(cleaned):
        raise RuntimeError(
            "ADAPTER_PUBLIC_KEY_HEX 格式不合法，必须为空或 64 位小写十六进制字符串"
        )
    return cleaned


def load_settings(environ: Mapping[str, str] | None = None) -> Settings:
    """从给定环境变量映射（默认 os.environ）加载并校验云端配置。"""
    env: Mapping[str, str] = os.environ if environ is None else environ

    allow_insecure_model_url = env.get("CAMPUS_TEST_ALLOW_INSECURE_MODEL", "") == "1"
    model_base_url = _validate_model_base_url(
        env.get("CAMPUS_MODEL_BASE_URL", DEFAULT_MODEL_BASE_URL),
        allow_insecure=allow_insecure_model_url,
    )
    model_api_key = env.get("CAMPUS_MODEL_API_KEY", "").strip()
    model_name = _validate_model_name(
        "CAMPUS_MODEL_NAME",
        env.get("CAMPUS_MODEL_NAME", DEFAULT_MODEL_NAME),
    )
    model_fallback_name = _validate_model_name(
        "CAMPUS_MODEL_FALLBACK_NAME",
        env.get("CAMPUS_MODEL_FALLBACK_NAME", DEFAULT_MODEL_FALLBACK_NAME),
    )
    admin_token = _validate_admin_token(env.get("CAMPUS_ADMIN_TOKEN", ""))
    quota_daily_default = _validate_quota_daily(
        env.get("QUOTA_DAILY_DEFAULT", DEFAULT_QUOTA_DAILY)
    )
    cloud_db_path = _validate_cloud_db_path(
        env.get("CLOUD_DB_PATH", DEFAULT_CLOUD_DB_PATH)
    )
    cors_origins = _validate_cors_origins(env.get("CAMPUS_CORS_ORIGINS", ""))
    min_app_version = _parse_min_app_version(
        env.get("MIN_APP_VERSION", DEFAULT_MIN_APP_VERSION)
    )
    android_apk_url = _parse_android_apk_url(env.get("ANDROID_APK_URL", ""))
    adapter_public_key_hex = _validate_adapter_public_key_hex(
        env.get("ADAPTER_PUBLIC_KEY_HEX", "")
    )
    invite_required = env.get("CAMPUS_REQUIRE_INVITE_CODE", "") == "1"

    return Settings(
        model_base_url=model_base_url,
        model_api_key=model_api_key,
        model_name=model_name,
        model_fallback_name=model_fallback_name,
        admin_token=admin_token,
        quota_daily_default=quota_daily_default,
        cloud_db_path=cloud_db_path,
        adapter_public_key_hex=adapter_public_key_hex,
        cors_origins=cors_origins,
        min_app_version=min_app_version,
        android_apk_url=android_apk_url,
        invite_required=invite_required,
        allow_insecure_model_url=allow_insecure_model_url,
        app_version="1.0.0",
    )
