#!/usr/bin/env python3
"""旧版接口测试隔离执行器（R-15 / AC-15）。

不改动 tests/test_api.py 一个字节：SQLite 在线备份 → 原样运行 python -m tests.test_api
→ 停服 → 用备份原子替换恢复 data/campus.db → 核对 SHA-256 完全一致。
stdout 输出单行 JSON，严格 9 键（契约见 docs/prd/05 §7.2.2）。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SUMMARY_RE = re.compile(r"合计\s*(\d+)\s*项，通过\s*(\d+)，失败\s*(\d+)")


def port_open(host: str, port: int, timeout: float = 0.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def main() -> int:
    parser = argparse.ArgumentParser(description="旧版 MVP 测试隔离执行器：跑完字节级恢复 data/campus.db")
    parser.add_argument("--db", default="data/campus.db")
    parser.add_argument("--timeout", type=int, default=180)
    args = parser.parse_args()

    def emit(code: int, *, ok=False, exit_code_child=-1, checks_passed=0, checks_total=0,
             sha256_before="", sha256_after="", db_restored=False, summary="", output_tail="") -> int:
        payload = {
            "ok": bool(ok),
            "exit_code_child": int(exit_code_child),
            "checks_passed": int(checks_passed),
            "checks_total": int(checks_total),
            "sha256_before": sha256_before,
            "sha256_after": sha256_after,
            "db_restored": bool(db_restored),
            "summary": summary,
            "output_tail": (output_tail or "")[-2000:],
        }
        print(json.dumps(payload, ensure_ascii=False), flush=True)
        return code

    # 参数校验
    if not (30 <= args.timeout <= 600):
        return emit(2, summary=f"--timeout 必须在 30..600 内，当前 {args.timeout}")

    db_path = Path(args.db)
    if not db_path.is_absolute():
        db_path = REPO_ROOT / args.db
    db_path = db_path.resolve()

    # 1) 前置硬检查（任一不满足直接退出 2，绝不进入测试）
    if not db_path.is_file():
        return emit(2, summary=f"被保护的库不存在：{db_path}（源库不存在绝不创建空库）")
    if not (REPO_ROOT / "tests" / "test_api.py").is_file():
        return emit(2, summary="tests/test_api.py 不存在，拒绝执行")
    if port_open("127.0.0.1", 8010):
        return emit(2, summary="检测到 127.0.0.1:8010 正在运行旧服务，为避免并发写库已拒绝执行；请先停止该服务再运行本脚本")

    # 2) WAL 归并与字节快照
    warnings: list[str] = []
    try:
        conn = sqlite3.connect(str(db_path), timeout=5)
        try:
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        finally:
            conn.close()
    except Exception as ex:
        warnings.append(f"WAL 归并失败（继续执行）：{ex}")
    before_bytes = db_path.read_bytes()
    sha256_before = hashlib.sha256(before_bytes).hexdigest()
    wal_file = db_path.with_name(db_path.name + "-wal")
    shm_file = db_path.with_name(db_path.name + "-shm")
    pre_wal = wal_file.exists()
    pre_shm = shm_file.exists()

    # 3) 启动被测子进程（原样未改的 tests/test_api.py）
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
    timed_out = False
    out_text = ""
    exit_code_child = -1
    spawn_error = ""
    try:
        proc = subprocess.Popen(
            [sys.executable, "-m", "tests.test_api"],
            cwd=str(REPO_ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, encoding="utf-8", errors="replace", env=env,
        )
    except Exception as ex:
        proc = None
        spawn_error = f"子进程启动异常：{ex}"

    if proc is not None:
        try:
            out_text, _ = proc.communicate(timeout=args.timeout)
            exit_code_child = proc.returncode if proc.returncode is not None else -1
        except subprocess.TimeoutExpired:
            # 4) 超时先杀整棵子进程树
            timed_out = True
            exit_code_child = -9
            if os.name == "nt":
                try:
                    subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                                   capture_output=True, timeout=15)
                except Exception:
                    pass
            else:
                try:
                    proc.kill()
                except Exception:
                    pass
            try:
                proc.wait(timeout=10)
            except Exception:
                pass
            try:
                rest, _ = proc.communicate(timeout=5)
                if rest:
                    out_text += rest
            except Exception:
                pass
            # 等 8791 测试服务器退出（写库者必须退出后才能恢复）
            deadline = time.time() + 5
            while port_open("127.0.0.1", 8791, 0.3) and time.time() < deadline:
                time.sleep(0.4)
            if port_open("127.0.0.1", 8791, 0.3):
                warnings.append("警告：127.0.0.1:8791 在 5 秒内未关闭")

    # 5) finally 无条件字节恢复（前面任何步骤报错也照样走这里）
    restore_error = ""
    db_restored = False
    sha256_after = ""
    try:
        tmp_path = db_path.with_name(db_path.name + f".restore_tmp_{os.getpid()}")
        with open(tmp_path, "wb") as f:
            f.write(before_bytes)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, db_path)
        # 仅清理本次测试新产生的 WAL/SHM 文件
        for p, pre_exists in ((wal_file, pre_wal), (shm_file, pre_shm)):
            if p.exists() and not pre_exists:
                try:
                    p.unlink()
                except OSError:
                    pass
        after_bytes = db_path.read_bytes()
        sha256_after = hashlib.sha256(after_bytes).hexdigest()
        db_restored = (sha256_after == sha256_before)
        if not db_restored:
            print("[严重] data/campus.db 恢复后 SHA-256 与备份前不一致，请人工检查备份！", file=sys.stderr)
    except Exception as ex:
        restore_error = f"恢复 data/campus.db 失败：{ex}"
        print(f"[严重] {restore_error}，请人工检查备份！", file=sys.stderr)

    # 6) 解析测试结果（取最后一个「合计 N 项，通过 P，失败 F」）
    checks_total = checks_passed = 0
    failed_checks = 0
    matched = SUMMARY_RE.findall(out_text or "")
    no_summary = False
    if matched:
        checks_total, checks_passed, failed_checks = (int(x) for x in matched[-1])
    else:
        no_summary = True

    # 7) 汇总
    ok = (exit_code_child == 0 and failed_checks == 0 and checks_passed >= 27
          and db_restored and not timed_out and not restore_error and not spawn_error)
    if restore_error or (not db_restored and not spawn_error):
        code = 2
        summary = "真实库恢复失败或哈希不一致，需要人工检查备份"
    elif timed_out:
        code = 2
        summary = "子进程超时被整树强杀，库已按备份字节级恢复"
    elif spawn_error:
        code = 2
        summary = spawn_error
    elif ok:
        code = 0
        summary = f"旧接口测试 {checks_total} 项通过 {checks_passed} 失败 {failed_checks}，真实库已字节级恢复（SHA-256 一致）"
    else:
        code = 1
        summary = f"旧接口测试 {checks_total} 项通过 {checks_passed} 失败 {failed_checks}，库已恢复"
    if warnings:
        summary += "（" + "；".join(warnings) + "）"
    if no_summary:
        summary += "（未匹配到测试汇总行（可能子进程提前异常退出））"

    return emit(code, ok=ok, exit_code_child=exit_code_child, checks_passed=checks_passed,
                checks_total=checks_total, sha256_before=sha256_before, sha256_after=sha256_after,
                db_restored=db_restored, summary=summary, output_tail=out_text)


if __name__ == "__main__":
    sys.exit(main())
