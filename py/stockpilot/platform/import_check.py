"""The import check: a Job imports no other Job, the platform imports no Job, no Job names an outside host, and no module but the outbound call's transports opens a URL. What two Jobs share (a constant, a helper, a
source's polling policy) lives in a module outside both, and the platform loads Jobs by name (`registry`), never by import. Only `io` signs a request to the Worker: no module elsewhere imports `hmac`.
It reads import statements only, relative ones resolved, so a check on a fixture tree and on the repo are the same call."""
from __future__ import annotations

import ast
import re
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


def _signs(node: ast.AST) -> bool:
    """Whether an import statement names `hmac`, the signature the Worker checks on every request."""
    if isinstance(node, ast.Import):
        return any(a.name == "hmac" for a in node.names)
    return isinstance(node, ast.ImportFrom) and not node.level and node.module == "hmac"


def _opens_urls(node: ast.AST) -> list[str]:
    """The wire modules an import statement names (`from urllib import request` is `urllib.request`)."""
    if isinstance(node, ast.Import):
        names = [a.name for a in node.names]
    elif isinstance(node, ast.ImportFrom) and not node.level:
        names = [f"{node.module}.{a.name}" for a in node.names] if node.module in ("urllib", "http") else [node.module or ""]
    else:
        return []
    return [n for n in names if any(n == m or n.startswith(m + ".") for m in WIRE_MODULES)]


HOST_NAMED = re.compile(r"https?://[\w-]")  # an address with a host; a bare scheme test (`startswith("https://")`) names none
HOSTS_TO_MOVE = {  # the Jobs whose source has no adapter yet: each leaves this list when its adapter lands, and none joins it
    "jobs/flows/__init__.py": "the raw store and the live flows read",
}


def _hosts_named(tree: ast.AST) -> list[int]:
    """The lines of every string in code that names a host; a docstring is prose, not an address."""
    prose = {id(n.body[0].value) for n in ast.walk(tree) if isinstance(n, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef))
             and n.body and isinstance(n.body[0], ast.Expr) and isinstance(n.body[0].value, ast.Constant)}
    return [n.lineno for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in prose and HOST_NAMED.search(n.value)]


def problems(root: Path) -> list[str]:
    """Every import under `root` (the `stockpilot` package folder) that breaks the rule, one line each."""
    top = root.name
    out: list[str] = []
    for path in sorted(root.rglob("*.py")):
        rel = path.relative_to(root)
        area = rel.parts[0]
        if area != "io":
            out += [f"{rel.as_posix()}:{node.lineno}: signs a request itself (hmac); the signed Worker client lives in `io`, and nothing else sends to the Worker"
                    for node in ast.walk(ast.parse(path.read_text())) if _signs(node)]
        if rel.as_posix() != TRANSPORTS:
            for node in ast.walk(ast.parse(path.read_text())):
                out += [f"{rel.as_posix()}:{node.lineno}: opens a URL itself ({m}); every outside request goes through the outbound call (`{TRANSPORTS}`)" for m in _opens_urls(node)]
        if area == "jobs" and rel.as_posix() not in HOSTS_TO_MOVE:
            out += [f"{rel.as_posix()}:{line}: names a host; a source's addresses belong to its adapter in `sources/`" for line in _hosts_named(ast.parse(path.read_text()))]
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
