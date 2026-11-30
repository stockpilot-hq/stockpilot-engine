"""No-legacy gate: v2's `legacy/` tree is deleted (v3.2 #295). A tracked file under `legacy/`, or a source file (code, workflow,
config) that names a `legacy/` path, fails. Docs may say the folder was deleted."""
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

SOURCE = {".ts", ".tsx", ".js", ".mjs", ".cjs", ".py", ".yml", ".yaml", ".toml", ".json", ".sh"}
PATH = re.compile(r"(?:^|[^A-Za-z0-9_-])legacy/")
MAX_BYTES = 2_000_000
SELF = {"tools/gates/no_legacy.py", "py/tests/ci_gates/test_no_legacy.py"}


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    rule: str

    def __str__(self):
        return f"{self.path}: {self.rule}" if not self.line else f"{self.path}:{self.line}: {self.rule}"


def tracked_files(root):
    out = subprocess.run(["git", "ls-files", "-z"], cwd=root, check=True, capture_output=True).stdout
    return [p for p in out.decode().split("\0") if p]


def scan_files(root, paths):
    root, found = Path(root), []
    for rel in paths:
        if rel in SELF:
            continue
        if rel.startswith("legacy/"):
            found.append(Finding(rel, 0, "file under legacy/"))
            continue
        p = root / rel
        if p.suffix not in SOURCE or not p.is_file() or p.stat().st_size > MAX_BYTES:
            continue
        for n, line in enumerate(p.read_text("utf-8", "replace").splitlines(), 1):
            if PATH.search(line):
                found.append(Finding(rel, n, "names a legacy/ path"))
    return found
