"""No-old-store gate (v3.2 #306): the publish door takes Parts and files only, and the old row store is dropped.

Fails on a tracked source file that
- names `dataset_rows` or `held_rows` (any language: code, workflow, config), or
- reads, writes or defines one of the tables the old store's Jobs filled (`universe`, `facts`, `funds`, ...), in the Worker's
  own code (api, contract, adapters, web, tools, checks: the D1 side).

Migrations may name them (they are how the tables went), and so may the tests that prove the move. Python is not scanned for the
second rule: its local store has tables of the same names, and no Job reads D1 directly. Docs may say what was dropped."""
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

SOURCE = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".yml", ".yaml", ".toml", ".json", ".sh", ".sql"}
D1_SIDE = ("api/", "contract/", "adapters/", "web/", "tools/", "checks/")
D1_SOURCE = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".sql"}
MAX_BYTES = 2_000_000

OLD_STORE = ("dataset_rows", "held_rows")
# What the old store's Jobs filled before Parts, and the bookkeeping beside it: dropped by api/src/publish/migrations/20261130230000.
V2_TABLES = (
    "runs", "calendar", "facts", "funds", "fund_holdings", "fund_calls", "list_rows", "market_health", "news_items", "universe",
    "stocklist", "calls_runs", "screen_runs", "record_runs", "history_runs", "mechanical_runs", "dividends_runs", "usprices_runs",
    "flags",
)
OLD_STORE_RE = re.compile(rf"\b({'|'.join(OLD_STORE)})\b")
_T = "|".join(V2_TABLES)
READ_RE = re.compile(rf"\b(?:from|join|into|update)\s+[\"`]?({_T})\b[\"`]?", re.IGNORECASE)
DEFINE_RE = re.compile(rf"sqliteTable\(\s*[\"']({_T})[\"']")
TRAILING_COMMENT = re.compile(r"\s(?://|#)\s.*$")

# Migrations name the tables they drop; the tests below prove the records moved first; the gate and its test name them to catch them.
EXEMPT = {
    "api/migrate/drop-old-store.test.ts",
    "checks/C-080-1.test.ts",  # a test of the news contract's regex, fed a made-up query string
    "tools/gates/no_old_store.py",
    "py/tests/ci_gates/test_no_old_store.py",
}


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    rule: str

    def __str__(self):
        return f"{self.path}:{self.line}: {self.rule}"


def tracked_files(root):
    out = subprocess.run(["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True).stdout
    return [p for p in out.decode().split("\0") if p]


def _is_comment(line: str) -> bool:
    s = line.lstrip()
    return s.startswith(("//", "*", "/*", "#", "--"))


def scan_files(root, paths):
    root, found = Path(root), []
    for rel in paths:
        p = root / rel
        if rel in EXEMPT or "/migrations/" in rel or p.suffix not in SOURCE:
            continue
        if not p.is_file() or p.stat().st_size > MAX_BYTES:
            continue
        d1_side = rel.startswith(D1_SIDE) and p.suffix in D1_SOURCE
        for n, line in enumerate(p.read_text("utf-8", "replace").splitlines(), 1):
            if m := OLD_STORE_RE.search(line):
                found.append(Finding(rel, n, f"names {m.group(1)}, the dropped row store"))
                continue
            if not d1_side or _is_comment(line):
                continue
            code = TRAILING_COMMENT.sub("", line)
            if m := READ_RE.search(code) or DEFINE_RE.search(code):
                found.append(Finding(rel, n, f"touches {m.group(1)}, a table the publish door no longer fills"))
    return found
