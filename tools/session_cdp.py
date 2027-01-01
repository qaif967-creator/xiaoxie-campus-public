"""通过 CDP 只读地检查 session_browser.py 打开的窗口。

用法（在已经打开 session_browser.py 的窗口之后运行）：
  python tools/session_cdp.py pages                 # 列出标签页
  python tools/session_cdp.py text                  # 当前页正文（前 3000 字）
  python tools/session_cdp.py links                 # 当前页链接
  python tools/session_cdp.py shot <file.png>       # 截图
  python tools/session_cdp.py goto <url>            # 在当前标签打开新地址（谨慎使用）
  python tools/session_cdp.py eval "<js 表达式>"     # 只读求值（仅用于读取 DOM）
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 9223


def _connect(p):
    return p.chromium.connect_over_cdp(f"http://127.0.0.1:{PORT}")


def _active(ctx):
    pages = [pg for c in ctx.contexts for pg in c.pages]
    if not pages:
        raise SystemExit("没有打开的页面")
    # 取最后一个可见页面
    return pages[-1]


def main() -> int:
    from playwright.sync_api import sync_playwright

    args = sys.argv[1:]
    match = None
    if "--match" in args:
        i = args.index("--match")
        match = args[i + 1]
        args = args[:i] + args[i + 2:]
    out_file = None
    if "--out" in args:
        i = args.index("--out")
        out_file = args[i + 1]
        args = args[:i] + args[i + 2:]
    if not args:
        print(__doc__)
        return 0
    cmd = args[0]

    with sync_playwright() as p:
        browser = _connect(p)
        ctxs = browser.contexts
        pages = [pg for c in ctxs for pg in c.pages]
        if match:
            pages = [pg for pg in pages if match in (pg.url or "")]

        if cmd == "pages":
            print(f"共 {len(pages)} 个页面")
            for i, pg in enumerate(pages):
                try:
                    t = pg.title()
                except Exception:
                    t = "?"
                print(f"  [{i}] {pg.url}\n        title={t!r}")
            return 0

        pg = _active(ctxs[0] if ctxs else None) if False else (pages[-1] if pages else None)
        if pg is None:
            raise SystemExit("没有页面")

        if cmd == "text":
            limit = int(args[1]) if len(args) > 1 else 3000
            txt = pg.evaluate("() => document.body ? document.body.innerText : ''")
            print(f"URL: {pg.url}\nTITLE: {pg.title()}\n---")
            print(txt[:limit])
            return 0

        if cmd == "links":
            items = pg.evaluate(
                "() => Array.from(document.querySelectorAll('a[href]')).map(a => ["
                "(a.innerText||'').trim().replace(/\\s+/g,' ').slice(0,60), a.href])")
            seen = set()
            for t, h in items:
                if not t:
                    continue
                k = (t, h)
                if k in seen:
                    continue
                seen.add(k)
                print(f"{t:60s} {h[:110]}")
            print(f"共 {len(seen)} 条链接")
            return 0

        if cmd == "shot":
            out = Path(args[1]) if len(args) > 1 else ROOT / "docs" / "shots" / "session.png"
            out.parent.mkdir(parents=True, exist_ok=True)
            pg.screenshot(path=str(out), full_page=False)
            print("saved", out)
            return 0

        if cmd == "goto":
            pg.goto(args[1], wait_until="domcontentloaded", timeout=60000)
            pg.wait_for_timeout(1500)
            print("now:", pg.url, "|", pg.title())
            return 0

        if cmd == "eval":
            js = args[1]
            res = pg.evaluate(js)
            text = json.dumps(res, ensure_ascii=False, indent=2) if not isinstance(res, str) else res
            if out_file:
                Path(out_file).parent.mkdir(parents=True, exist_ok=True)
                Path(out_file).write_text(text, encoding="utf-8")
                print(f"saved {out_file} ({len(text)} chars)")
            print(text[:2500])
            return 0

        print("未知命令:", cmd)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
