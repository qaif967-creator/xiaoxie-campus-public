"""适配包规则与签名纯函数（T-016 / R-16，PRD 05 §7.2.5）。

与服务端 cloud/adapters.py 共用同一份校验函数（单向 import 纯函数，严禁两处各写一套正则导致漂移）。
hash_and_sign 公式与 §4.3.2/§6.6.4 逐字一致：canonical_json(spec)+'\\n'+(bundle_js??'') 的 SHA-256，
签名对象为 32 字节原始摘要（不是 64 字符 hex 文本），Ed25519 确定性签名后标准 Base64。
seed32 与 key_file 内容绝不进 body/日志/stdout。
"""
from __future__ import annotations

import base64
import hashlib
import json

from cloud.adapters import (  # noqa: F401  （复用服务端规则，防漂移）
    adapter_sha256,
    scan_bundle_js,
    validate_config_overrides,
    validate_modules_spec,
)
from cloud.ed25519 import sign as ed25519_sign


def hash_and_sign(modules_spec: dict, bundle_js: str | None, seed32: bytes) -> tuple[str, str]:
    """返回 (sha256_hex, signature_b64)。bundle_js 空串归一为 None。"""
    bundle_norm = bundle_js if (bundle_js is not None and bundle_js != "") else None
    s = json.dumps(modules_spec, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n" + (bundle_norm or "")
    sha256_hex = hashlib.sha256(s.encode("utf-8")).hexdigest()
    digest32 = bytes.fromhex(sha256_hex)
    sig64 = ed25519_sign(seed32, digest32)
    signature_b64 = base64.b64encode(sig64).decode("ascii")
    return sha256_hex, signature_b64


def parse_seed_hex(text: str) -> bytes:
    """私钥种子文件内容 strip 后须严格 64 位 hex（32 字节），否则 ValueError。"""
    cleaned = text.strip()
    if len(cleaned) != 64:
        raise ValueError("私钥文件格式错误（需 64 位十六进制种子）")
    return bytes.fromhex(cleaned)  # 非 hex 抛 ValueError