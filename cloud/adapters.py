"""采集适配包校验与发布（T-004 / R-02、R-16、R-17，RISK-20）。

modules_spec 校验：根对象 3 键 + modules/biz_items/link_only 各自 16 键白名单子集
（modules 15 键不含 item_key、biz_items 15 键不含 module_key、link_only 恰 5 键）
+ 10 条语义规则（键集合精确覆盖、query_path 恒等于 '/jwglxt'+entry_path、POST 只读
查询命名正则与 doType=list、参数名/值写操作关键词黑名单、headers_extra 只允许
Content-Type/Accept、parser_id 内置枚举、timeout 区间、代码特征字符串拒收等）。
bundle_js：UTF-8 ≤64KB + 15 条静态扫描规则（含 close_script_tag 与 html_comment_open
两条防闭合规则）。config_overrides：6 键白名单且只能收紧不能放宽。
sha256 口径：canonical_json(modules_spec) + '\n' + (bundle_js ?? '')，签名对象为
sha256 的 32 字节原始摘要，Ed25519 验签用纯标准库 cloud/ed25519.py。
"""

from __future__ import annotations

import base64
from datetime import datetime, timezone
import json
import re
import sqlite3
from typing import Any
from urllib.parse import parse_qsl

from cloud.db import write_transaction
from cloud.ed25519 import verify as ed25519_verify
from cloud.kb import canonical_json, sha256_hex
from cloud.protocol import CloudError

MODULE_KEYS_8 = ("grades", "xsxyqk", "plan_courses", "timetable", "exams", "warning", "biz_status", "notices")
BIZ_ITEM_KEYS_7 = ("xkmd", "yxkc_filter_result", "textbook_detail", "textbook_fee", "xyyj", "person_info", "thesis_grade")
LINK_ONLY_KEYS_8 = (
    "course_pre_select",
    "course_self_select",
    "xk_confirm",
    "bk_confirm",
    "cx_apply",
    "credit_apply",
    "major_change_fx",
    "thesis_flow",
)
PARSER_IDS = frozenset(
    {"grades_table", "xsxyqk_tables_and_summary", "timetable_grid_or_list", "exams_table", "simple_table", "notice_list"}
)

_ITEM_KEYS_BASE = frozenset(
    {
        "module_key",
        "item_key",
        "gnmkdm",
        "menu_name",
        "entry_path",
        "mode",
        "query_method",
        "query_path",
        "query_params",
        "headers_extra",
        "body_template",
        "selectors",
        "column_map",
        "expect_min_tables",
        "parser_id",
        "timeout_override_ms",
    }
)
MODULE_ITEM_KEYS = _ITEM_KEYS_BASE - {"item_key"}  # 15 键
BIZ_ITEM_KEYS = _ITEM_KEYS_BASE - {"module_key"}   # 15 键
LINK_ONLY_KEYS = frozenset({"item_key", "gnmkdm", "menu_name", "entry_path", "mode"})
REQUIRED_ENTRY_KEYS = frozenset(
    {
        "gnmkdm",
        "menu_name",
        "entry_path",
        "mode",
        "query_method",
        "query_path",
        "query_params",
        "body_template",
        "selectors",
        "column_map",
        "expect_min_tables",
        "parser_id",
    }
)

CONFIG_OVERRIDE_KEYS_6 = frozenset(
    {
        "sync.pre_ask_modules",
        "sync.auto_min_interval_minutes",
        "jwxt.min_interval_ms",
        "sync.daily_round_cap",
        "module_query_params",
        "selectors",
    }
)
PRE_ASK_ALLOWED = frozenset({"grades", "timetable", "xsxyqk", "plan_courses", "exams", "warning"})

POST_PATH_RE = re.compile(r"^/jwglxt/[a-z0-9_]+/[a-z0-9_]+_cx[A-Za-z0-9]*\.html$")
GET_PATH_RE = re.compile(r"^/jwglxt/[a-z0-9_]+/[a-zA-Z0-9_]+\.html$")
PARAM_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,40}$")
CODE_FEATURE_RE = re.compile(r"eval\(|function|=>")
EN_WRITE_RE = re.compile(
    r"(?<![A-Za-z])(?:save|submit|delete|remove|confirm|apply|add|update|insert|drop|audit)(?![A-Za-z])",
    re.IGNORECASE,
)
CN_WRITE_WORDS = ("提交", "保存", "确认", "申请", "报名", "退选", "退课", "删除", "修改", "导入", "审核", "核定")

EXTERNAL_HOSTS_ALLOWED = frozenset({"njwxt.swupl.edu.cn", "dc.swupl.edu.cn"})
BUNDLE_MAX_BYTES = 65536


def _reject(reason: str, message: str, fields: list[str] | None = None) -> CloudError:
    details: dict[str, Any] = {"reason": reason}
    if fields:
        details["invalid_fields"] = fields
    return CloudError(400, "invalid_params", message, details=details)


def _write_keywords_in(text: str) -> bool:
    """中文 12 词子串黑名单 + 英文 11 词整词黑名单（{xnm}/{xqm} 先替换为 '1' 再测）。"""
    probe = (text or "").replace("{xnm}", "1").replace("{xqm}", "1")
    if any(word in probe for word in CN_WRITE_WORDS):
        return True
    return bool(EN_WRITE_RE.search(probe))


def _has_code_feature(v: Any) -> bool:
    if isinstance(v, str):
        return bool(CODE_FEATURE_RE.search(v))
    if isinstance(v, dict):
        return any(_has_code_feature(k) or _has_code_feature(x) for k, x in v.items())
    if isinstance(v, (list, tuple)):
        return any(_has_code_feature(x) for x in v)
    return False


def _validate_entry_fields(e: dict[str, Any], label: str, idx: int) -> None:
    where = f"{label}[{idx}]"
    if e["mode"] not in ("query_readonly", "link_only"):
        raise _reject("mode_invalid", f"{where} 的 mode 非法")
    method = e["query_method"]
    if method not in ("GET", "POST"):
        raise _reject("query_method_invalid", f"{where} 的 query_method 只能是 GET/POST")
    entry_path = e["entry_path"]
    if not isinstance(entry_path, str) or not entry_path.startswith("/") or "jwglxt" in entry_path.lower():
        raise _reject("entry_path_invalid", f"{where} 的 entry_path 必须以 / 开头且不含 /jwglxt 前缀")
    query_path = e["query_path"]
    if query_path != "/jwglxt" + entry_path:
        raise _reject("query_path_mismatch", f"{where} 的 query_path 必须恒等于 '/jwglxt' + entry_path")

    if method == "POST":
        if not POST_PATH_RE.fullmatch(query_path):
            raise _reject("post_path_not_readonly_query", f"{where} 的 POST 路径不匹配只读查询命名正则")
        body = e["body_template"]
        if not isinstance(body, str) or not body.strip():
            raise _reject("body_template_required", f"{where} 的 POST body_template 必须为非空串")
        pairs = parse_qsl(body, keep_blank_values=True)
        if len(pairs) > 20:
            raise _reject("body_params_too_many", f"{where} 的 body_template 参数对数超 20")
        keys_list = [k for k, _ in pairs]
        if len(set(keys_list)) != len(keys_list):
            raise _reject("body_params_duplicate", f"{where} 的 body_template 参数键重复")
        dtypes = [v for k, v in pairs if k == "doType"]
        if len(dtypes) != 1 or dtypes[0] != "list":
            raise _reject("doType_not_list", f"{where} 的 doType 必须恰好出现一次且值为 list")
        if _write_keywords_in(body):
            raise _reject("param_write_keyword", f"{where} 的 body_template 含写操作关键词")
    else:
        if e["body_template"] is not None:
            raise _reject("get_body_forbidden", f"{where} 的 GET 模块 body_template 必须为 null")
        if not GET_PATH_RE.fullmatch(query_path):
            raise _reject("get_path_invalid", f"{where} 的 GET 路径不匹配页面路径正则")

    qp = e["query_params"]
    if not isinstance(qp, dict) or len(qp) > 20:
        raise _reject("query_params_invalid", f"{where} 的 query_params 必须为 ≤20 键的对象")
    for k, v in qp.items():
        if not isinstance(k, str) or not PARAM_KEY_RE.fullmatch(k):
            raise _reject("param_key_invalid", f"{where} 的参数键名非法", [k])
        if not isinstance(v, str) or len(v) > 200:
            raise _reject("param_value_invalid", f"{where} 的参数值必须为 ≤200 字符串", [k])
        if k == "doType" and v != "list":
            raise _reject("doType_not_list", f"{where} 的 doType 只能为 list")
        if _write_keywords_in(k) or _write_keywords_in(v):
            raise _reject("param_write_keyword", f"{where} 的参数含写操作关键词", [k])

    he = e.get("headers_extra")
    if he is not None:
        if not isinstance(he, dict) or set(map(str, he.keys())) - {"Content-Type", "Accept"}:
            raise _reject("headers_extra_invalid", f"{where} 的 headers_extra 只允许 Content-Type 与 Accept")
        if any(not isinstance(x, str) for x in he.values()):
            raise _reject("headers_extra_invalid", f"{where} 的 headers_extra 值必须为字符串")

    for k in ("selectors", "column_map"):
        v = e[k]
        if not isinstance(v, dict) or any(not isinstance(x, str) for x in v.values()):
            raise _reject(f"{k}_invalid", f"{where} 的 {k} 必须为字符串值对象")

    emt = e["expect_min_tables"]
    if not isinstance(emt, int) or isinstance(emt, bool) or emt < 0:
        raise _reject("expect_min_tables_invalid", f"{where} 的 expect_min_tables 必须为 ≥0 整数")
    if e["parser_id"] not in PARSER_IDS:
        raise _reject("parser_id_invalid", f"{where} 的 parser_id 不在内置解析器枚举内")
    tom = e.get("timeout_override_ms")
    if tom is not None and (not isinstance(tom, int) or isinstance(tom, bool) or not (10000 <= tom <= 90000)):
        raise _reject("timeout_invalid", f"{where} 的 timeout_override_ms 必须在 10000..90000")

    if _has_code_feature(e):
        raise _reject("code_feature_in_spec", f"{where} 的配置值含 eval(/function/=> 代码特征")


def _validate_entries(entries: Any, count: int, expected_keys, allowed_keys, key_field: str, label: str) -> None:
    if not isinstance(entries, list) or len(entries) != count:
        raise _reject(f"{label}_count_invalid", f"{label} 必须为长度 {count} 的数组")
    seen = set()
    forbidden_field = "item_key" if key_field == "module_key" else "module_key"
    for idx, e in enumerate(entries):
        if not isinstance(e, dict):
            raise _reject(f"{label}_entry_invalid", f"{label}[{idx}] 必须为对象")
        keys = set(e.keys())
        if forbidden_field in keys:
            raise _reject("key_namespace_violation", f"{label}[{idx}] 禁止出现 {forbidden_field}")
        if not keys <= allowed_keys:
            raise _reject(
                "whitelist_key_violation",
                f"{label}[{idx}] 含白名单外键",
                sorted(keys - allowed_keys),
            )
        if key_field not in keys:
            raise _reject("missing_key", f"{label}[{idx}] 缺少 {key_field}")
        kv = e[key_field]
        if kv in seen:
            raise _reject("duplicate_key", f"{label}[{idx}] 的 {key_field} 重复")
        seen.add(kv)
        missing = REQUIRED_ENTRY_KEYS - keys
        if missing:
            raise _reject("missing_required", f"{label}[{idx}] 缺少必填键", sorted(missing))
        _validate_entry_fields(e, label, idx)
    if seen != set(expected_keys):
        raise _reject(
            f"{label}_key_set_mismatch",
            f"{label} 的 {key_field} 集合必须精确覆盖 {count} 个键",
            sorted(set(expected_keys) - seen),
        )


def _validate_link_only(links: Any) -> None:
    if not isinstance(links, list) or len(links) != 8:
        raise _reject("link_only_count_invalid", "link_only 必须为长度 8 的数组")
    seen = set()
    for idx, e in enumerate(links):
        if not isinstance(e, dict) or set(e.keys()) != LINK_ONLY_KEYS:
            raise _reject(
                "link_only_shape_invalid",
                f"link_only[{idx}] 只允许 item_key/gnmkdm/menu_name/entry_path/mode 5 个键",
            )
        if e["mode"] != "link_only":
            raise _reject("link_only_mode_invalid", f"link_only[{idx}] 的 mode 恒为 link_only")
        ik = e["item_key"]
        if ik not in LINK_ONLY_KEYS_8 or ik in seen:
            raise _reject("link_only_key_invalid", f"link_only[{idx}] 的 item_key 非法或重复")
        seen.add(ik)
        if not isinstance(e["entry_path"], str) or not e["entry_path"].startswith("/"):
            raise _reject("link_only_path_invalid", f"link_only[{idx}] 的 entry_path 必须以 / 开头")
        if _has_code_feature(e):
            raise _reject("code_feature_in_spec", f"link_only[{idx}] 的配置值含代码特征")
    if seen != set(LINK_ONLY_KEYS_8):
        raise _reject("link_only_key_set_mismatch", "link_only 的 item_key 集合必须精确覆盖 8 个 B 组键")


def validate_modules_spec(spec: Any) -> None:
    """§6.6.1 Schema + §6.6.2 全部语义规则的纯 Python 实现；失败抛 CloudError(400)。"""
    if not isinstance(spec, dict):
        raise _reject("root_not_object", "modules_spec 必须为对象")
    if set(spec.keys()) != {"modules", "biz_items", "link_only"}:
        raise _reject("root_keys_invalid", "modules_spec 根对象只允许 modules/biz_items/link_only 3 个键")
    _validate_entries(spec["modules"], 8, MODULE_KEYS_8, MODULE_ITEM_KEYS, "module_key", "modules")
    _validate_entries(spec["biz_items"], 7, BIZ_ITEM_KEYS_7, BIZ_ITEM_KEYS, "item_key", "biz_items")
    _validate_link_only(spec["link_only"])


def validate_config_overrides(ov: Any) -> dict[str, Any]:
    """6 键白名单 + 只能收紧不能放宽；任一项非法整单拒绝。"""
    if ov is None:
        return {}
    if not isinstance(ov, dict):
        raise _reject("schema_invalid", "config_overrides 必须为对象", ["config_overrides"])
    invalid: list[str] = []
    for k, v in ov.items():
        if k not in CONFIG_OVERRIDE_KEYS_6:
            invalid.append(k)
            continue
        if k == "sync.pre_ask_modules":
            if (
                not isinstance(v, list)
                or len(set(v)) != len(v)
                or any(x not in PRE_ASK_ALLOWED for x in v)
            ):
                invalid.append(k)
        elif k == "sync.auto_min_interval_minutes":
            if not isinstance(v, int) or isinstance(v, bool) or not (120 <= v <= 1440):
                invalid.append(k)
        elif k == "jwxt.min_interval_ms":
            if not isinstance(v, int) or isinstance(v, bool) or not (3000 <= v <= 60000):
                invalid.append(k)
        elif k == "sync.daily_round_cap":
            if not isinstance(v, int) or isinstance(v, bool) or not (1 <= v <= 8):
                invalid.append(k)
        elif k in ("module_query_params", "selectors"):
            if not isinstance(v, dict):
                invalid.append(k)
    if invalid:
        raise _reject("schema_invalid", "config_overrides 含白名单外键或放宽方向的值", sorted(invalid))
    return ov


def scan_bundle_js(code: str) -> list[str]:
    """bundle_js 15 条静态扫描规则（13 条行为黑名单 + 2 条防闭合规则），返回命中的 rule_id。"""
    violations: list[str] = []

    def add(rule: str) -> None:
        if rule not in violations:
            violations.append(rule)

    if not isinstance(code, str) or not code.strip():
        add("len_over_64k")
        return violations
    if len(code.encode("utf-8")) > BUNDLE_MAX_BYTES:
        add("len_over_64k")
    if re.search(r"\beval\s*\(", code):
        add("eval_call")
    if re.search(r"new\s+Function\s*\(", code):
        add("new_function")
    if re.search(r"setTimeout\s*\(\s*['\"]", code):
        add("settimeout_str")
    if re.search(r"setInterval\s*\(\s*['\"]", code):
        add("setinterval_str")
    for m in re.finditer(r"https?://([A-Za-z0-9.-]+)", code):
        if m.group(1).lower() not in EXTERNAL_HOSTS_ALLOWED:
            add("external_url")
            break
    if re.search(r"navigator\.sendBeacon", code):
        add("send_beacon")
    if re.search(r"<img", code, re.IGNORECASE):
        add("img_tag_str")
    if re.search(r"new\s+Image\s*\(|new\s+Image\b", code):
        add("new_image")
    if re.search(r"document\.cookie", code):
        add("read_cookie")
    if re.search(r"localStorage\s*\.\s*setItem\s*\(", code) or re.search(r"localStorage\s*\[", code):
        add("storage_write")
    if re.search(r"\.submit\s*\(|requestSubmit\s*\(", code):
        add("form_submit")
    if re.search(r"\.click\s*\(", code):
        add("click_call")
    if re.search(r"</script", code, re.IGNORECASE):
        add("close_script_tag")
    if "<!--" in code:
        add("html_comment_open")
    return violations


def adapter_sha256(modules_spec: Any, bundle_js: str | None) -> str:
    """§4.3.2 口径：canonical_json(modules_spec) + '\n' + (bundle_js ?? '')。"""
    return sha256_hex(canonical_json(modules_spec) + "\n" + (bundle_js or ""))


def publish_adapters(conn: sqlite3.Connection, settings: Any, payload: dict[str, Any]) -> dict[str, Any]:
    """入库前全量校验（schema/白名单/静态扫描/sha256/Ed25519 验签）+ 单事务落库。"""
    if not isinstance(payload, dict):
        raise _reject("schema_invalid", "发布请求体必须为对象")
    extra = set(payload.keys()) - {
        "modules_spec",
        "bundle_js",
        "sha256",
        "signature",
        "config_overrides",
        "min_app_version",
        "rollback_of_adapter",
    }
    if extra:
        raise _reject("schema_invalid", "请求体含未声明字段（extra=forbid）", sorted(extra))

    spec = payload.get("modules_spec")
    if isinstance(spec, str):
        try:
            spec = json.loads(spec)
        except Exception:
            raise _reject("schema_invalid", "modules_spec 字符串无法解析为 JSON 对象")
    validate_modules_spec(spec)
    overrides = validate_config_overrides(payload.get("config_overrides"))

    bundle_js = payload.get("bundle_js")
    if bundle_js is not None and not isinstance(bundle_js, str):
        raise _reject("bundle_invalid", "bundle_js 必须为字符串或 null")
    if bundle_js:
        violations = scan_bundle_js(bundle_js)
        if violations:
            raise _reject(
                f"bundle_static_blocked:{violations[0]}",
                f"bundle_js 静态扫描未通过：{violations[0]}",
                violations,
            )

    sha_req = payload.get("sha256")
    if not isinstance(sha_req, str) or not re.fullmatch(r"[0-9a-f]{64}", sha_req):
        raise _reject("sha256_invalid", "sha256 必须为 64 位小写 hex")
    sha_calc = adapter_sha256(spec, bundle_js)
    if sha_req.lower() != sha_calc:
        raise _reject("sha256_mismatch", "sha256 与服务端重算结果不一致（适配包哈希不符拒载）")

    signature = payload.get("signature")
    signed = False
    if bundle_js:
        if not isinstance(signature, str) or not signature.strip():
            raise _reject("signature_required_for_bundle", "bundle_js 非空时 signature 必填")
        pub_hex = settings.adapter_public_key_hex or ""
        if not re.fullmatch(r"[0-9a-f]{64}", pub_hex):
            raise _reject("pubkey_not_configured", "服务器未配置合法的 ADAPTER_PUBLIC_KEY_HEX")
        try:
            sig_bytes = base64.b64decode(signature, validate=True)
            ok = len(sig_bytes) == 64 and ed25519_verify(
                bytes.fromhex(pub_hex), bytes.fromhex(sha_calc), sig_bytes
            )
        except Exception:
            ok = False
        if not ok:
            raise _reject("signature_invalid", "Ed25519 验签未通过")
        signed = True

    min_app = payload.get("min_app_version") or "1.0.0"
    if not isinstance(min_app, str) or not re.fullmatch(r"\d+\.\d+\.\d+", min_app):
        raise _reject("min_app_version_invalid", "min_app_version 必须为 X.Y.Z 语义版本")

    row = conn.execute("SELECT version FROM cloud_adapters ORDER BY id DESC LIMIT 1").fetchone()
    base = row["version"] if row else "0.0.0"
    major, minor, patch = (int(x) for x in base.split("."))
    new_version = f"{major}.{minor}.{patch + 1}"
    now = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    rollback_of = payload.get("rollback_of_adapter")
    detail = {
        "version": new_version,
        "sha256": sha_calc,
        "has_bundle_js": bool(bundle_js),
        "signed": signed,
    }
    if rollback_of:
        detail["rollback_of_adapter"] = rollback_of

    with write_transaction(conn):
        conn.execute("UPDATE cloud_adapters SET is_active = 0 WHERE is_active = 1")
        conn.execute(
            "INSERT INTO cloud_adapters (version, sha256, modules_spec_json, bundle_js, signature, "
            "config_overrides, min_app_version, is_active, published_by, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'admin', ?)",
            (
                new_version,
                sha_calc,
                canonical_json(spec),
                bundle_js,
                signature,
                canonical_json(overrides) if overrides else None,
                min_app,
                now,
            ),
        )
        conn.execute(
            "INSERT INTO cloud_admin_audit (actor, action, target, detail_json, ip_hash, created_at) "
            "VALUES ('admin', 'publish_adapters', ?, ?, NULL, ?)",
            (new_version, canonical_json(detail), now),
        )

    return {
        "ok": True,
        "version": new_version,
        "sha256": sha_calc,
        "has_bundle_js": bool(bundle_js),
        "config_overrides": overrides or None,
        "created_at": now,
    }


def adapter_manifest(conn: sqlite3.Connection) -> dict[str, Any]:
    row = conn.execute(
        "SELECT version, sha256, bundle_js, config_overrides, min_app_version, created_at "
        "FROM cloud_adapters WHERE is_active = 1"
    ).fetchone()
    if row is None:
        return {
            "version": "",
            "sha256": "",
            "has_bundle_js": False,
            "config_overrides": None,
            "min_app_version": None,
            "published_at": None,
            "bundle_allowed_platforms": ["android"],
        }
    return {
        "version": row["version"],
        "sha256": row["sha256"],
        "has_bundle_js": bool(row["bundle_js"]),
        "config_overrides": json.loads(row["config_overrides"]) if row["config_overrides"] else None,
        "min_app_version": row["min_app_version"],
        "published_at": row["created_at"],
        "bundle_allowed_platforms": ["android"],
    }


def adapter_package(conn: sqlite3.Connection, version: str) -> dict[str, Any]:
    if not isinstance(version, str) or not re.fullmatch(r"\d+\.\d+\.\d+", version or ""):
        raise _reject("version_invalid", "version 必须为 X.Y.Z 语义版本")
    row = conn.execute(
        "SELECT version, sha256, modules_spec_json, bundle_js, signature, config_overrides, min_app_version "
        "FROM cloud_adapters WHERE version = ?",
        (version,),
    ).fetchone()
    if row is None:
        raise _reject("version_not_found", "适配包版本不存在或未保留")
    return {
        "version": row["version"],
        "sha256": row["sha256"],
        "modules_spec": json.loads(row["modules_spec_json"]),
        "bundle_js": row["bundle_js"],
        "signature": row["signature"],
        "config_overrides": json.loads(row["config_overrides"]) if row["config_overrides"] else None,
        "min_app_version": row["min_app_version"],
    }
