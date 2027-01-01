"""一键启动：python run.py  （默认 http://127.0.0.1:8000）

    python run.py                 # 本机使用
    python run.py --lan           # 允许同一 Wi-Fi 下的手机访问（0.0.0.0）
    python run.py --port 8080
"""
from __future__ import annotations

import argparse
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))


def _lan_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("223.5.5.5", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def main() -> None:
    ap = argparse.ArgumentParser(description="Campus Agent 本地版")
    ap.add_argument("--lan", action="store_true", help="监听 0.0.0.0，手机可访问")
    ap.add_argument("--port", type=int, default=8010,
                    help="默认 8010（本机 8000 被 LinkDrop 固定占用，避免冲突）")
    ap.add_argument("--reseed", action="store_true", help="重建演示数据")
    args = ap.parse_args()

    from app import bootstrap

    info = bootstrap.ensure_ready(force_seed=args.reseed)
    host = "0.0.0.0" if args.lan else "127.0.0.1"
    print(f"[Campus Agent] 知识库: {info.get('documents')} 份文档 / {info.get('chunks')} 条切片")
    print(f"[Campus Agent] 本机访问: http://127.0.0.1:{args.port}")
    if args.lan:
        print(f"[Campus Agent] 手机访问（同一 Wi-Fi）: http://{_lan_ip()}:{args.port}")

    import uvicorn
    uvicorn.run("app.api:app", host=host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
