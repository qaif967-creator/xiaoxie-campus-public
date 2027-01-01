"""给学生本人登录用的可视化浏览器会话窗口。

- 有头真实 Chromium，独立的用户数据目录（不碰你日常浏览器）
- 带远程调试端口，后续可用 session_cdp.py 只读地检查/取数
- 登录完全由你本人手动完成，脚本不做任何自动填表/点击/刷新

用法：
  python tools/session_browser.py                 # 打开门户
  python tools/session_browser.py --url https://i.swupl.edu.cn/
  python tools/session_browser.py --close-now     # 让正在运行的窗口关闭

结束方式：关闭窗口，或创建 data/state/close_browser.flag 文件。
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / "data" / "state"
STATE.mkdir(parents=True, exist_ok=True)
PROFILE = STATE / "browser_profile"
FLAG = STATE / "close_browser.flag"
LOG = STATE / "session_browser.log"
DEFAULT_PORT = 9223


def log(msg: str) -> None:
    line = f"[{datetime.now().strftime('%H:%M:%S')}] {msg}"
    print(line, flush=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def find_browser() -> str | None:
    cands = [
        os.environ.get("CAMPUS_BROWSER", ""),
        os.path.expandvars(r"%LOCALAPPDATA%\ms-playwright\chromium-1260\chrome-win64\chrome.exe"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in cands:
        if c and Path(c).exists():
            return c
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="https://portal.swupl.edu.cn/")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--close-now", action="store_true")
    args = ap.parse_args()

    if args.close_now:
        FLAG.write_text("close", encoding="utf-8")
        print("已写关闭标记，窗口会在 2 秒内关闭。")
        return 0

    if FLAG.exists():
        FLAG.unlink()

    from playwright.sync_api import sync_playwright

    exe = find_browser()
    log(f"启动有头浏览器 profile={PROFILE}")
    with sync_playwright() as p:
        kw = dict(
            user_data_dir=str(PROFILE),
            headless=False,
            locale="zh-CN",
            no_viewport=True,
            args=[
                f"--remote-debugging-port={args.port}",
                "--disable-blink-features=AutomationControlled",
                "--start-maximized",
            ],
        )
        if exe:
            kw["executable_path"] = exe
        ctx = p.chromium.launch_persistent_context(**kw)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        try:
            page.goto(args.url, wait_until="domcontentloaded", timeout=60000)
        except Exception as e:
            log(f"打开 {args.url} 时提示: {type(e).__name__}: {str(e)[:80]}")
        log(f"已打开: {page.url} | 标题: {page.title()!r}")
        log(f"CDP: http://127.0.0.1:{args.port}  等待登录后检查……")

        # 只等待，不做任何自动化操作
        while not FLAG.exists():
            try:
                time.sleep(2)
            except KeyboardInterrupt:
                break
        log("收到关闭标记，关闭窗口")
        try:
            ctx.close()
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
