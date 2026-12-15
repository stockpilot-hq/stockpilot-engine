"""The import check: a Job imports no other Job, the platform imports no Job, and no module but the outbound call's transports opens a URL. What two Jobs share (a constant, a helper, a
source's polling policy) lives in a module outside both, and the platform loads Jobs by name (`registry`), never by import.
It reads import statements only, relative ones resolved, so a check on a fixture tree and on the repo are the same call."""
from __future__ import annotations

import ast
from pathlib import Path


def _targets(node: ast.AST, package: list[str], top: str) -> list[str]:
    """The dotted modules an import statement names; `from jobs import b` names `jobs.b`, as `b` may be a module."""
    if isinstance(node, ast.Import):
        return [a.name for a in node.names]
    if not isinstance(node, ast.ImportFrom):
        return []
    if node.level:
        base = package[: len(package) - (node.level - 1)]
        module = ".".join([*base, *([node.module] if node.module else [])])
    else:
        module = node.module or ""
    return [f"{module}.{a.name}" for a in node.names] if module == f"{top}.jobs" else [module]


TRANSPORTS = "platform/client.py"  # the transports under the outbound call: the one file that may open a URL
WIRE_MODULES = ("urllib.request", "http.client", "socket", "curl_cffi", "requests", "httpx", "aiohttp")  # a module that opens connections


def _opens_urls(node: ast.AST) -> list[str]:
    """The wire modules an import statement names (`from urllib import request` is `urllib.request`)."""
    if isinstance(node, ast.Import):
        names = [a.name for a in node.names]
    elif isinstance(node, ast.ImportFrom) and not node.level:
        names = [f"{node.module}.{a.name}" for a in node.names] if node.module in ("urllib", "http") else [node.module or ""]
    else:
        return []
    return [n for n in names if any(n == m or n.startswith(m + ".") for m in WIRE_MODULES)]


def problems(root: Path) -> list[str]:
    """Every import under `root` (the `stockpilot` package folder) that breaks the rule, one line each."""
    top = root.name
    out: list[str] = []
    for path in sorted(root.rglob("*.py")):
        rel = path.relative_to(root)
        area = rel.parts[0]
        if rel.as_posix() != TRANSPORTS:
            for node in ast.walk(ast.parse(path.read_text())):
                out += [f"{rel.as_posix()}:{node.lineno}: opens a URL itself ({m}); every outside request goes through the outbound call (`{TRANSPORTS}`)" for m in _opens_urls(node)]
        if area not in ("jobs", "platform"):
            continue
        package = [top, *rel.parts[:-1]]  # the package a relative import counts from
        own = rel.parts[1] if area == "jobs" and len(rel.parts) > 1 else None
        for node in ast.walk(ast.parse(path.read_text())):
            seen = set()
            for target in _targets(node, package, top):
                parts = target.split(".")
                if parts[:2] != [top, "jobs"] or target in seen:
                    continue
                job = parts[2] if len(parts) > 2 else None
                if area == "platform" or (job is not None and job != own):
                    seen.add(target)
                    who = "the platform imports a Job" if area == "platform" else "a Job imports another Job"
                    out.append(f"{rel.as_posix()}:{node.lineno}: {who} ({target}); move what they share outside both")
    return out
