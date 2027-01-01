"""加载 cloud/.env 并启动云端服务（本地开发用）。

用法：
    python cloud/serve.py            # 默认 127.0.0.1:8011
    python cloud/serve.py --port 8011 --host 127.0.0.1

云端 config.load_settings 直接读 os.environ，本启动器先把 cloud/.env 注入环境再导入应用，
使模块级 create_app() 与路由都拿到同一份配置。.env 含密钥，已被 .gitignore 排除，禁止提交。
生产部署应改用服务器环境变量 / 进程管理器注入，并换用稳定 HTTPS 上游（不依赖家里电脑网关）。
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent


def load_env_file(path: Path) -> int:
    if not path.exists():
        return 0
    n = 0
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip()
        if k and k not in os.environ:  # 已存在的环境变量优先，便于临时覆盖
            os.environ[k] = v
            n += 1
    return n


def main() -> None:
    ap = argparse.ArgumentParser(description="Campus Agent 云端本地启动器")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8011)
    args = ap.parse_args()

    loaded = load_env_file(HERE / ".env")
    sys.path.insert(0, str(REPO))

    from cloud.config import load_settings

    settings = load_settings()  # 启动安全自检（HTTPS/令牌强度/DB 隔离等）
    print(f"[serve] 已加载 cloud/.env {loaded} 项", flush=True)
    print(f"[serve] model_base_url={settings.model_base_url}", flush=True)
    print(f"[serve] model={settings.model_name} fallback={settings.model_fallback_name}", flush=True)
    print(f"[serve] cloud_db_path={settings.cloud_db_path}", flush=True)
    print(f"[serve] api_key=[len {len(settings.model_api_key)}] admin_token=[len {len(settings.admin_token)}]", flush=True)
    print(f"[serve] listening http://{args.host}:{args.port}", flush=True)

    import uvicorn

    uvicorn.run("cloud.main:app", host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()