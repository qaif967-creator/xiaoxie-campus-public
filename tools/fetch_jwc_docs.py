"""教务处制度文件采集器（真实可用，已在 2026-12 验证）。

做的事：
  1. 用「有头」Chromium 打开 jwc.swupl.edu.cn 一次，让站点完成浏览器校验并拿到 Cookie；
  2. 之后用 Cookie 复用 HTTP 请求，高速抓取列表页和正文；
  3. 正文按 div.article-ct 提取，写入 data/kb/docs/*.txt，并生成 meta/documents.json。

为什么必须要有头浏览器：
  站点使用瑞数类动态防护，无头浏览器 / 纯 HTTP 客户端会一直拿到 412 挑战页（约 39 字节）。
  有头真实浏览器会执行挑战脚本、拿到几枚 Cookie，之后纯 HTTP 即可 200。

用法：
  python tools/fetch_jwc_docs.py                 # 全量（约 2 分钟）
  python tools/fetch_jwc_docs.py --limit 3       # 只抓前 3 份，验证用
  python tools/fetch_jwc_docs.py --keep-browser  # 调试：显示浏览器窗口（默认就是有头）
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import config  # noqa: E402

try:
    from lxml import html as LH
except ImportError:  # pragma: no cover
    print("缺少 lxml：pip install lxml")
    raise SystemExit(1)

BASE = "https://jwc.swupl.edu.cn"
LIST_PAGES = [
    f"{BASE}/glzd/xsjxglzd/index.htm",   # 学生教学管理制度
    f"{BASE}/glzd/xxxgglzd/index.htm",   # 学校相关管理制度
    f"{BASE}/bszn/index.htm",            # 办事指南
]
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36")


def find_browser() -> str | None:
    """找一个可用的 Chromium/Chrome 可执行文件。"""
    env = config  # 占位，避免 lint 误报未使用
    import os
    candidates = [
        os.environ.get("CAMPUS_BROWSER", ""),
        os.path.expandvars(r"%LOCALAPPDATA%\ms-playwright\chromium-1260\chrome-win64\chrome.exe"),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if c and Path(c).exists():
            return c
    return None


def get_cookies() -> str:
    """有头浏览器打开首页，拿到挑战通过后的 Cookie 串。"""
    from playwright.sync_api import sync_playwright

    exe = find_browser()
    with sync_playwright() as p:
        kw = dict(headless=False, args=["--disable-blink-features=AutomationControlled"])
        if exe:
            kw["executable_path"] = exe
        b = p.chromium.launch(**kw)
        ctx = b.new_context(locale="zh-CN")
        pg = ctx.new_page()
        pg.goto(BASE + "/", wait_until="commit", timeout=45000)
        pg.wait_for_timeout(6500)  # 等挑战脚本执行完
        cookies = ctx.cookies()
        b.close()
    return "; ".join(f"{c['name']}={c['value']}" for c in cookies)


def http_get(url: str, cookie: str) -> str:
    req = urllib.request.Request(url, headers={
        "User-Agent": UA, "Cookie": cookie, "Referer": BASE + "/",
        "Accept-Language": "zh-CN,zh;q=0.9",
    })
    raw = urllib.request.urlopen(req, timeout=25).read()
    return raw.decode("utf-8", "replace")


def parse_list(html_s: str, page_url: str) -> list[dict]:
    """从列表页提取 (标题, 日期, 链接)。"""
    doc = LH.fromstring(html_s)
    out = []
    for a in doc.xpath("//a[@href]"):
        t = " ".join(a.text_content().split())
        h = a.get("href", "")
        m = re.search(r"(\d{4}-\d{2}-\d{2})\s*$", t)
        if not m:
            continue
        title = re.sub(r"\s*\d{4}-\d{2}-\d{2}\s*$", "", t).strip()
        if len(title) < 4:
            continue
        url = h if h.startswith("http") else page_url.rsplit("/", 1)[0] + "/" + h.lstrip("./")
        out.append({"title": title, "date": m.group(1), "url": url})
    # 去重同名
    seen, uniq = set(), []
    for x in out:
        if x["title"] in seen:
            continue
        seen.add(x["title"]); uniq.append(x)
    return uniq


def extract_body(html_s: str) -> str:
    doc = LH.fromstring(html_s)
    for xp in ["//div[contains(@class,'article-ct')]",
               "//div[contains(@class,'jw-article-ct')]",
               "//div[contains(@class,'v_news_content')]"]:
        node = doc.xpath(xp)
        if not node:
            continue
        paras = [" ".join(p.text_content().split()) for p in node[0].xpath(".//p")]
        paras = [p for p in paras if p]
        text = "\n".join(paras) if len("\n".join(paras)) > 300 else " ".join(node[0].text_content().split())
        if len(text) > 300:
            return text
    return ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="只抓前 N 份（0=全部）")
    ap.add_argument("--out", default=str(config.KB_DOCS_DIR))
    args = ap.parse_args()

    config.ensure_dirs()
    out_dir = Path(args.out); out_dir.mkdir(parents=True, exist_ok=True)
    meta_dir = config.KB_META_DIR; meta_dir.mkdir(parents=True, exist_ok=True)

    print("① 启动有头浏览器，通过站点校验并获取 Cookie …")
    cookie = get_cookies()
    if not cookie:
        print("没有拿到 Cookie"); return 1
    print(f"   Cookie 共 {len(cookie.split(';'))} 项")

    print("② 抓取列表页 …")
    items: list[dict] = []
    for u in LIST_PAGES:
        try:
            html_s = http_get(u, cookie)
            got = parse_list(html_s, u)
            print(f"   {u} → {len(got)} 条")
            items.extend(got)
        except Exception as e:
            print(f"   {u} 失败: {type(e).__name__} {e}")
    # 跨页去重
    seen, uniq = set(), []
    for x in items:
        if x["title"] in seen:
            continue
        seen.add(x["title"]); uniq.append(x)
    print(f"   去重后 {len(uniq)} 份")
    if args.limit:
        uniq = uniq[:args.limit]

    print("③ 抓取正文 …")
    meta = []
    for i, d in enumerate(uniq, 1):
        try:
            body = extract_body(http_get(d["url"], cookie))
            if len(body) < 300:
                print(f"   {i:2d} 跳过（正文过短）{d['title'][:30]}")
                continue
            doc_no = re.search(r"(西政[^〔\[]{0,8}[〔\[]\d{4}[〕\]]\s*\d+\s*号)", body)
            fn = re.sub(r'[\\/:*?"<>|]', "_", d["title"])[:60] + ".txt"
            (out_dir / fn).write_text(body, encoding="utf-8")
            meta.append({**d, "doc_no": doc_no.group(1) if doc_no else None, "chars": len(body), "file": fn})
            print(f"   {i:2d} OK {len(body):6d} 字  {d['title'][:34]}")
        except Exception as e:
            print(f"   {i:2d} FAIL {d['title'][:30]} {type(e).__name__}: {e}")
        time.sleep(1.0)

    if not args.limit:
        (meta_dir / "documents.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"  已写 {meta_dir / 'documents.json'}（{len(meta)} 份）")
    print("完成。如需重建索引：python -c \"from app import bootstrap; bootstrap.ensure_ready()\"")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
