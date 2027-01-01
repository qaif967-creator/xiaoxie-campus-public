"""测试夹具与静态样本隐私扫描门禁（T-012 / R-13、R-22、R-24，PRD 05 §7.2.3）。

扫描 tests/fixtures/ 下 JSON：凭证模式（CASTGC/JSESSIONID/ST-/sk-）一票否决；真实手机号/身份证模式检测；
analysis_golden.json 额外校验合成身份（student_no 以 TEST_ 开头、name==='基准学生'）。
stdout 单行 JSON {ok, violations, scanned_files, summary}，0 违规退出 0。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
FIXTURES = REPO / "tests" / "fixtures"

CRED_PATTERNS = [
    ("credential_castgc", re.compile(r"CASTGC\s*[=:]")),
    ("credential_jsessionid", re.compile(r"JSESSIONID\s*[=:]")),
    ("credential_ticket", re.compile(r"ST-\d{2,}-")),
    ("credential_apikey", re.compile(r"sk-[A-Za-z0-9]{16,}")),
]
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
ID_RE = re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")


def scan_text(text: str, fname: str) -> list:
    violations = []
    for name, pat in CRED_PATTERNS:
        if pat.search(text):
            violations.append({"file": fname, "line": 1, "rule": name})
    if PHONE_RE.search(text):
        violations.append({"file": fname, "line": 1, "rule": "real_phone"})
    if ID_RE.search(text):
        violations.append({"file": fname, "line": 1, "rule": "real_id_card"})
    return violations


def main() -> None:
    violations = []
    scanned = []
    for p in sorted(FIXTURES.glob("*.json")):
        scanned.append(p.name)
        text = p.read_text(encoding="utf-8")
        violations.extend(scan_text(text, p.name))
        if p.name == "analysis_golden.json":
            try:
                data = json.loads(text)
                stu = data.get("student", {})
                if not (isinstance(stu.get("student_no"), str) and stu["student_no"].startswith("TEST_")
                        and stu.get("name") == "基准学生"):
                    violations.append({"file": p.name, "line": 1, "rule": "golden_identity_not_synthetic"})
            except Exception:
                violations.append({"file": p.name, "line": 1, "rule": "golden_identity_not_synthetic"})
    ok = len(violations) == 0
    print(json.dumps({"ok": ok, "violations": violations, "scanned_files": scanned,
                      "summary": f"violations={len(violations)} scanned={len(scanned)}"}, ensure_ascii=False))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()