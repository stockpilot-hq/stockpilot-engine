"""Agent-docs gate (owner, 11 Dec 2026): what an agent reads stays true.

- Every path an agent doc names in backticks exists: whole from the repo root, as the end of a tracked path (`platform/job.py`), or as a
  tracked file's name (`run.yml`). A token counts as a path when it ends in a file extension or a `/`, or starts with a top-level folder.
- Every term `GLOSSARY.md` defines (`**Term**` at a line's start) is used in the code, in any spelling (`Liquidity floor`, `liquidity_floor`,
  `LiquidityFloor`). A term the code no longer uses is deleted from the glossary, not marked gone.
"""
import re
import subprocess
from pathlib import Path

AGENT_DOCS = ["CLAUDE.md", "AGENTS.md", "GLOSSARY.md", "docs/handoff.md", "docs/agents/*.md", "web/src/**/README.md", "py/**/README.md"]
CODE_DIRS = ["py/stockpilot", "api/src", "web/src", "contract/src", "adapters/src", "money", "tools", "config", "schemas", ".github"]
OPTIONAL = {"GLOSSARY-MAP.md"}  # docs/agents/domain.md: read it only "if it exists"
_EXT = re.compile(r"\.(md|ts|tsx|js|mjs|py|ya?ml|toml|jsonl?|css|html|svg|csv|sql|txt|sh)$")
_TOP = {"api", "web", "py", "contract", "adapters", "money", "tools", "config", "schemas", "docs", "checks", "fixtures", ".github", ".claude"}


def _is_path(token: str) -> bool:
    if token.startswith(("http", "/", "~", "-")) or any(c in token for c in "<>*{}$=()|\"' "):
        return False
    return bool(_EXT.search(token)) or token.endswith("/") or ("/" in token and token.split("/")[0] in _TOP)


def missing_paths(text: str, files: list[str]) -> list[str]:
    """The backticked paths in `text` that no tracked file in `files` (repo-relative) is, ends with, or lies under."""
    names = {Path(f).name for f in files}
    out = []
    for m in re.finditer(r"`([^`\s]+)`", text):
        token = re.sub(r":\d+(-\d+)?$", "", m.group(1).rstrip(",.:;"))
        if not _is_path(token) or token in OPTIONAL:
            continue
        bare = token.rstrip("/")
        found = (
            any(f == bare or f.startswith(bare + "/") or f.endswith("/" + bare) or (bare.startswith(".") and len(bare) > 4 and f.endswith(bare)) for f in files)
            or ("/" not in bare and bare in names)
        )
        if not found and token not in out:
            out.append(token)
    return out


def _squash(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.lower())


def unused_terms(glossary: str, code: str) -> list[str]:
    """The glossary's terms that appear nowhere in `code`, in any spelling. A bracketed note after a term is not part of it."""
    hay = _squash(code)
    out = []
    for m in re.finditer(r"^\*\*([^*]+)\*\*", glossary, re.M):
        term = m.group(1).strip()
        if _squash(re.sub(r"\s*\(.*?\)", "", term)) not in hay:
            out.append(term)
    return out


def _tracked(root: Path, *paths: str) -> list[str]:
    out = subprocess.run(["git", "ls-files", *paths], cwd=root, capture_output=True, text=True, check=True).stdout
    return [f for f in out.split("\n") if f]


def repo_missing_paths(root: Path) -> list[str]:
    files = _tracked(root)
    docs = sorted({p for pattern in AGENT_DOCS for p in root.glob(pattern)})
    return [f"{d.relative_to(root)}: `{t}`" for d in docs for t in missing_paths(d.read_text(), files)]


def repo_unused_terms(root: Path) -> list[str]:
    code = "\n".join((root / f).read_text(errors="ignore") for f in _tracked(root, *CODE_DIRS) if not f.endswith(".md") and (root / f).is_file())
    return unused_terms((root / "GLOSSARY.md").read_text(), code)
