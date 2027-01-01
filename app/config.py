"""集中配置。所有路径都由这里出，避免散落硬编码。"""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
KB_DIR = DATA_DIR / "kb"
KB_DOCS_DIR = KB_DIR / "docs"
KB_META_DIR = KB_DIR / "meta"
STATE_DIR = DATA_DIR / "state"
DB_PATH = DATA_DIR / "campus.db"

# 可选：接入 OpenAI 兼容的大模型做自然语言润色（不配也能跑）
LLM_BASE_URL = os.getenv("CAMPUS_LLM_BASE_URL", "").rstrip("/")
LLM_API_KEY = os.getenv("CAMPUS_LLM_API_KEY", "")
LLM_MODEL = os.getenv("CAMPUS_LLM_MODEL", "qwen-turbo")

# 当前登录的学生（单用户本地版；多用户时由会话决定）
ACTIVE_STUDENT_NO = os.getenv("CAMPUS_STUDENT_NO", "2023DEMO001")


def ensure_dirs() -> None:
    for d in (DATA_DIR, KB_DOCS_DIR, KB_META_DIR, STATE_DIR):
        d.mkdir(parents=True, exist_ok=True)
