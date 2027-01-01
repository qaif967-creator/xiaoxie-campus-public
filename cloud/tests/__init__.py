"""测试包初始化：注入隔离的临时库路径与测试管理令牌，避免 import cloud.main 误碰真实路径。"""

from __future__ import annotations

import atexit
import os
from pathlib import Path
import shutil
import tempfile

_PKG_TMP_DIR = tempfile.mkdtemp(prefix="campus_cloud_pkg_")
atexit.register(shutil.rmtree, _PKG_TMP_DIR, True)

os.environ.setdefault("CAMPUS_ADMIN_TOKEN", "test-only-admin-token-0123456789abcdef")
os.environ["CLOUD_DB_PATH"] = str(Path(_PKG_TMP_DIR) / "import_default.db")
