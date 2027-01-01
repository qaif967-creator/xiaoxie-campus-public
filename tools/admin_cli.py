"""管理员 8 子命令统一 CLI（T-016 / R-08/R-10/R-16/R-20/R-21，PRD 05 §7.2.5）。

子命令闭集严格 8 个：create-invites / revoke-invite / list-invites / publish-kb / rollback-kb /
publish-adapters / rollback-adapters / usage。公共参数挂在主解析器（子命令名之前）。
stdout 恒单行 JSON（含 ok 与 summary）；退出码：2xx 业务 ok→0，401/403→3，4xx/5xx/网络→1，本地参数/文件错→2，缺令牌非 TTY→3。
管理令牌与模型 Key 绝不打印到 stdout/stderr。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import time
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from tools.admin_http import (  # noqa: E402
    clean_optional_none,
    map_exit_code,
    request_json,
    resolve_admin_token,
    strip_sensitive,
)

SUBCOMMANDS = [
    "create-invites", "revoke-invite", "list-invites", "publish-kb",
    "rollback-kb", "publish-adapters", "rollback-adapters", "usage",
]

_ssh_procs: list[subprocess.Popen] = []


def emit(obj: dict, code: int) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    sys.exit(code)


def fail(summary: str, code: int, **extra) -> None:
    emit({"ok": False, "summary": summary, **extra}, code)


def resolve_base_url(args) -> str:
    if args.base_url:
        u = urlparse(args.base_url)
        if u.hostname not in ("127.0.0.1", "localhost") or u.username or u.password or u.query or u.fragment:
            fail("--base-url 仅允许回环地址（127.0.0.1/localhost），不得含账号密码/query/hash", 2)
        return args.base_url.rstrip("/")
    if args.local:
        return "http://127.0.0.1:8011"
    if args.via_ssh:
        # 复用已有 18011 隧道
        try:
            with socket.create_connection(("127.0.0.1", 18011), timeout=0.4):
                return "http://127.0.0.1:18011"
        except OSError:
            pass
        # 自动建隧道
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        proc = subprocess.Popen(
            ["ssh", "-i", args.ssh_key, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new",
             "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=15", "-N",
             "-L", f"{port}:127.0.0.1:8011", f"{args.ssh_user}@{args.ssh_host}"],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        _ssh_procs.append(proc)
        deadline = time.time() + 15
        while time.time() < deadline:
            if proc.poll() is not None:
                break
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                    return f"http://127.0.0.1:{port}"
            except OSError:
                time.sleep(0.3)
        fail("SSH 隧道 15 秒内未建立，请检查 SSH 配置或改用 --base-url", 2)
    return "http://127.0.0.1:8011"


def cleanup_ssh() -> None:
    for proc in _ssh_procs:
        try:
            proc.terminate()
            proc.wait(timeout=5)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def need_token() -> str:
    tok = resolve_admin_token()
    if not tok:
        fail("未设置 CAMPUS_ADMIN_TOKEN，且当前非交互终端无法隐藏输入", 3)
    return tok  # type: ignore[return-value]


def read_json_file(path: str) -> dict:
    try:
        with open(path, encoding="utf-8") as f:
            obj = json.load(f)
        if not isinstance(obj, dict):
            raise ValueError("not object")
        return obj
    except Exception:
        fail(f"JSON 文件读取失败或格式损坏：{path}", 2)
        raise  # unreachable


# ---------------- 8 子命令 ----------------

def cmd_create_invites(args, base):
    if not (1 <= args.count <= 50 and 1 <= args.days <= 90 and 1 <= args.max_uses <= 10 and 0 <= len(args.note) <= 100):
        fail("参数越界（count 1..50 / days 1..90 / max_uses 1..10 / note 0..100）", 2)
    tok = need_token()
    status, payload = request_json(base, "POST", "/api/v1/admin/invites", tok,
                                   {"count": args.count, "days": args.days, "max_uses": args.max_uses, "note": args.note})
    code = map_exit_code(status, payload)
    items = [strip_sensitive(it, keep_code=True) for it in payload.get("items", [])]
    emit({"ok": code == 0, "items": items, "summary": payload.get("summary", "邀请码已创建，请立即复制保存明文 code")}, code)


def cmd_revoke_invite(args, base):
    if not args.invite_id:
        fail("--invite-id 必填", 2)
    tok = need_token()
    status, payload = request_json(base, "POST", "/api/v1/admin/invites/revoke", tok, {"invite_id": args.invite_id})
    code = map_exit_code(status, payload)
    emit({"ok": code == 0, "invite_id": payload.get("invite_id"), "revoked_at": payload.get("revoked_at"),
          "summary": payload.get("summary", "邀请码已吊销")}, code)


def cmd_list_invites(args, base):
    if not (1 <= args.limit <= 200):
        fail("--limit 须 1..200", 2)
    tok = need_token()
    status, payload = request_json(base, "GET", f"/api/v1/admin/invites?limit={args.limit}", tok)
    code = map_exit_code(status, payload)
    items = [strip_sensitive(it, keep_code=False) for it in payload.get("items", [])]
    emit({"ok": code == 0, "items": items, "summary": payload.get("summary", "邀请码列表")}, code)


def cmd_publish_kb(args, base):
    from tools.admin_collect_public import precheck_draft
    draft = read_json_file(args.file)
    errors = precheck_draft(draft)
    if errors:
        fail("预检未通过：" + "; ".join(errors), 1, precheck_errors=errors)
    tok = need_token()
    body = clean_optional_none(draft)
    if args.rollback_of is not None:
        body["rollback_of_version"] = args.rollback_of
    status, payload = request_json(base, "POST", "/api/v1/admin/kb/publish", tok, body, timeout=60)
    code = map_exit_code(status, payload)
    unchanged = bool(payload.get("unchanged"))
    if code == 0 and unchanged and not args.allow_unchanged:
        code = 1
    emit({"ok": payload.get("ok", False), "version": payload.get("version"), "prev_version": payload.get("prev_version"),
          "sha256": payload.get("sha256"), "doc_count": payload.get("doc_count", 0),
          "window_count": payload.get("window_count", 0), "unchanged": unchanged,
          "summary": payload.get("summary", "公开库发布")}, code)


def cmd_rollback_kb(args, base):
    if args.to_version < 1:
        fail("--to-version 须 >= 1", 2)
    tok = need_token()
    status, payload = request_json(base, "GET", f"/api/v1/admin/kb/packs?version={args.to_version}", tok)
    if status == 400 or map_exit_code(status, payload) != 0:
        fail(f"历史版本 {args.to_version} 快照不存在或已被裁剪，请用 admin_collect_public.py 原文重建", 1)
    pack = payload.get("pack", {})
    docs = pack.get("documents", [])
    id_to_index = {d["id"]: i for i, d in enumerate(docs)}
    documents = []
    for d in docs:
        item = {"title": d["title"], "source_url": d["source_url"]}
        for k in ("doc_no", "issuer", "category", "published", "file"):
            if d.get(k) is not None:
                item[k] = d[k]
        documents.append(item)
    chunks = []
    for c in pack.get("doc_chunks", []):
        if c["document_id"] not in id_to_index:
            fail("快照损坏：切片引用了不存在的文档", 1)
        ch = {"doc_index": id_to_index[c["document_id"]], "text": c["text"]}
        if c.get("article_no") is not None:
            ch["article_no"] = c["article_no"]
        if c.get("chapter") is not None:
            ch["chapter"] = c["chapter"]
        chunks.append(ch)
    seen = {ch["doc_index"] for ch in chunks if ch["text"]}
    if any(i not in seen for i in range(len(docs))):
        fail("快照缺少切片，请用 admin_collect_public.py 原文重建", 1)
    body = {"documents": documents, "doc_chunks": chunks, "rollback_of_version": args.to_version}
    for key in ("notices", "campus_services", "time_windows", "calendar_events"):
        if key in pack:
            body[key] = pack[key]
    status2, payload2 = request_json(base, "POST", "/api/v1/admin/kb/publish", tok, body, timeout=60)
    code = map_exit_code(status2, payload2)
    version = payload2.get("version")
    prev = payload2.get("prev_version")
    if code == 0 and version is not None and prev is not None and not version > prev:
        code = 1
    emit({"ok": payload2.get("ok", False), "from_version": args.to_version, "version": version,
          "prev_version": prev, "sha256": payload2.get("sha256"), "doc_count": payload2.get("doc_count", 0),
          "window_count": payload2.get("window_count", 0), "summary": payload2.get("summary", "公开库回滚")}, code)


def _load_seed(key_file: str) -> bytes:
    from tools.adapter_rules import parse_seed_hex
    try:
        with open(key_file, encoding="utf-8") as f:
            return parse_seed_hex(f.read())
    except Exception:
        fail("私钥文件格式错误（需 64 位十六进制种子），未执行签名", 2)
        raise


def cmd_publish_adapters(args, base):
    from tools.adapter_rules import hash_and_sign, scan_bundle_js, validate_config_overrides, validate_modules_spec
    from cloud.protocol import CloudError
    spec = read_json_file(args.spec_file)
    seed = _load_seed(args.key_file)
    bundle_js = None
    if args.bundle_file:
        try:
            with open(args.bundle_file, encoding="utf-8") as f:
                bundle_js = f.read()
        except Exception:
            fail(f"bundle 文件读取失败：{args.bundle_file}", 2)
    overrides = read_json_file(args.config_overrides_file) if args.config_overrides_file else {}
    try:
        validate_modules_spec(spec)
        overrides = validate_config_overrides(overrides)
        if bundle_js:
            problems = scan_bundle_js(bundle_js)
            if problems:
                fail("bundle_js 静态扫描未通过：" + "; ".join(problems), 1)
    except CloudError as e:
        fail(f"适配包校验未通过：{e.message}", 1)
    sha256_hex, signature_b64 = hash_and_sign(spec, bundle_js, seed)
    tok = need_token()
    body = {"modules_spec": spec, "bundle_js": bundle_js, "sha256": sha256_hex,
            "signature": signature_b64, "config_overrides": overrides, "min_app_version": args.min_app_version}
    status, payload = request_json(base, "POST", "/api/v1/admin/adapters/publish", tok, body)
    code = map_exit_code(status, payload)
    emit({"ok": code == 0, "version": payload.get("version"), "sha256": payload.get("sha256", ""),
          "has_bundle_js": bool(bundle_js), "summary": payload.get("summary", "适配包发布")}, code)


def cmd_rollback_adapters(args, base):
    from tools.adapter_rules import hash_and_sign, scan_bundle_js, validate_modules_spec
    from cloud.protocol import CloudError
    if not re.fullmatch(r"\d+\.\d+\.\d+", args.to_version):
        fail("--to-version 须为 X.Y.Z 语义版本", 2)
    seed = _load_seed(args.key_file)
    tok = need_token()
    status, payload = request_json(base, "GET", "/api/v1/admin/adapters/list?limit=100", tok)
    if map_exit_code(status, payload) != 0:
        fail("无法获取适配包列表", 1)
    target = next((it for it in payload.get("items", []) if it.get("version") == args.to_version), None)
    if target is None:
        fail(f"目标历史版本 {args.to_version} 不存在", 1)
    spec = target.get("modules_spec")
    if isinstance(spec, str):
        spec = json.loads(spec)
    bundle_js = target.get("bundle_js")
    overrides = target.get("config_overrides") or {}
    if args.config_overrides_file:
        overrides = read_json_file(args.config_overrides_file)
    try:
        validate_modules_spec(spec)
        if bundle_js:
            problems = scan_bundle_js(bundle_js)
            if problems:
                fail("历史包不符合现行静态扫描规则，请用新规则生成", 1)
    except CloudError as e:
        fail(f"历史包不符合现行校验规则：{e.message}", 1)
    sha256_hex, signature_b64 = hash_and_sign(spec, bundle_js, seed)
    body = {"modules_spec": spec, "bundle_js": bundle_js, "sha256": sha256_hex, "signature": signature_b64,
            "config_overrides": overrides, "min_app_version": args.min_app_version, "rollback_of_adapter": args.to_version}
    status2, payload2 = request_json(base, "POST", "/api/v1/admin/adapters/publish", tok, body)
    code = map_exit_code(status2, payload2)
    emit({"ok": code == 0, "rolled_back_from_version": args.to_version, "version": payload2.get("version"),
          "sha256": payload2.get("sha256", ""), "summary": payload2.get("summary", "适配包回滚")}, code)


def cmd_usage(args, base):
    if args.date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", args.date):
        fail("--date 须匹配 YYYY-MM-DD", 2)
    if not (1 <= args.limit <= 200):
        fail("--limit 须 1..200", 2)
    tok = need_token()
    qs = f"limit={args.limit}" + (f"&date={args.date}" if args.date else "")
    status, payload = request_json(base, "GET", f"/api/v1/admin/usage?{qs}", tok)
    code = map_exit_code(status, payload)
    emit({"ok": code == 0, "date": payload.get("date", args.date), "totals": payload.get("totals", {}),
          "by_account": payload.get("by_account", []), "summary": payload.get("summary", "用量统计")}, code)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="admin_cli.py", description="Campus Agent 管理员 8 子命令 CLI")
    p.add_argument("--via-ssh", action=argparse.BooleanOptionalAction, default=True)
    p.add_argument("--ssh-host", default="43.136.53.73")
    p.add_argument("--ssh-user", default="ubuntu")
    p.add_argument("--ssh-key", default=r"C:\Users\<user>\.ssh\opencode_deploy")
    p.add_argument("--local", action="store_true", default=False)
    p.add_argument("--base-url", default="")
    sub = p.add_subparsers(dest="command", required=True)

    s = sub.add_parser("create-invites"); s.add_argument("--count", type=int, default=1); s.add_argument("--days", type=int, default=7); s.add_argument("--max-uses", type=int, default=1); s.add_argument("--note", default="")
    s = sub.add_parser("revoke-invite"); s.add_argument("--invite-id", required=True)
    s = sub.add_parser("list-invites"); s.add_argument("--limit", type=int, default=50)
    s = sub.add_parser("publish-kb"); s.add_argument("--file", required=True); s.add_argument("--allow-unchanged", action="store_true"); s.add_argument("--rollback-of", type=int, default=None)
    s = sub.add_parser("rollback-kb"); s.add_argument("--to-version", type=int, required=True)
    s = sub.add_parser("publish-adapters"); s.add_argument("--spec-file", required=True); s.add_argument("--bundle-file", default=""); s.add_argument("--key-file", required=True); s.add_argument("--config-overrides-file", default=""); s.add_argument("--min-app-version", default="1.0.0")
    s = sub.add_parser("rollback-adapters"); s.add_argument("--to-version", required=True); s.add_argument("--key-file", required=True); s.add_argument("--config-overrides-file", default=""); s.add_argument("--min-app-version", default="1.0.0")
    s = sub.add_parser("usage"); s.add_argument("--date", default=""); s.add_argument("--limit", type=int, default=50)
    return p


HANDLERS = {
    "create-invites": cmd_create_invites, "revoke-invite": cmd_revoke_invite, "list-invites": cmd_list_invites,
    "publish-kb": cmd_publish_kb, "rollback-kb": cmd_rollback_kb, "publish-adapters": cmd_publish_adapters,
    "rollback-adapters": cmd_rollback_adapters, "usage": cmd_usage,
}


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        base = resolve_base_url(args)
        HANDLERS[args.command](args, base)
    finally:
        cleanup_ssh()


if __name__ == "__main__":
    main()