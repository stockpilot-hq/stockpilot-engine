"""Privacy gate: a PR's diff (added lines), title and body must carry no name, rupee amount, PAN or ISIN.

A finding names where, which line and which rule. It never holds the matched text, so logs stay clean.
Zip bundles a PR adds or changes are scanned member by member (`scan_zip`).
The deny list of names arrives as one CI secret (PRIVACY_DENY_LIST), one term per line.
"""
import ast
import io
import re
import tokenize
import zipfile
from dataclasses import dataclass

PAN = re.compile(r"(?<![A-Za-z0-9])[A-Z]{5}[0-9]{4}[A-Z](?![A-Za-z0-9])")
DUMMY_PAN = re.compile(r"^(ABCDE1234F|([A-Z])\2{4}(\d)\3{3}\2)$")  # obvious placeholders
ISIN = re.compile(r"(?<![A-Za-z0-9])IN[EF][0-9A-Z]{8}[0-9](?![A-Za-z0-9])")
PLACEHOLDER_ISIN = "INE000"  # no issuer has this code: tests use it for invented stocks (owner's change, 5 Dec 2026)
RUPEES = re.compile(r"(?:₹|\bRs\.?|\bINR)\s?\d[\d,]*(?:\.\d+)?", re.I)
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})")
SAFE_EMAIL = re.compile(r"^(noreply|no-reply)@|@(example\.com|[\w.-]*\.test|users\.noreply\.github\.com|anthropic\.com|google\.com)$", re.I)
ACCOUNT = re.compile(r"(?<![\w.\-])\d{9,18}(?![\w.\-])")
ACCOUNT_CONTEXT = re.compile(r"\baccounts?\b|\ba/c\b|\bacct\b|\bfolio\b|client[ _-]?id|\bdemat\b|\bdp[ _-]?id|\bifsc\b|\biban\b|\bbo[ _-]?id\b", re.I)


# Recorded public market data (NSE and BSE files, filings, news) lives here and carries ISINs, rupee figures and the contact
# details filings print. Those rules are off in this folder only (ticket #373); a name from the deny list and a PAN still fail.
PUBLIC_DATA_DIR = "py/tests/fixtures/"
PUBLIC_DATA_RULES = frozenset({"isin", "rupee-amount", "email", "account-number"})


# Tests and the e2e checks hold invented share prices and the prices of public stocks. Only the rupee-amount rule is off for
# them (owner's change, 5 Dec 2026): a name, PAN, email, account number and real ISIN still fail there.
TEST_FILE = re.compile(r"(^|/)test_[^/]*\.py$|_test\.py$|\.test\.(ts|tsx|js|jsx|mjs)$")
E2E_CHECKS = "tools/e2e/checks.json"


def rupees_allowed(where):
    return where == E2E_CHECKS or bool(TEST_FILE.search(where))


class NoDenyList(Exception):
    """Without the list the check cannot vouch for anything, so it blocks."""


@dataclass(frozen=True)
class Finding:
    where: str  # "title", "body" or a diff file path
    line: int
    rule: str

    def __str__(self):
        return f"{self.where}:{self.line}: {self.rule}"


def load_deny_terms(text):
    if not text or not text.strip():
        raise NoDenyList("PRIVACY_DENY_LIST is empty or missing: the privacy check cannot run")
    terms = [ln.strip() for ln in text.splitlines()]
    return [t for t in terms if t and not t.startswith("#")]


def scan_text(where, text, deny_terms, first_line=1):
    terms = [t.lower() for t in deny_terms]
    found = []
    for n, line in enumerate(text.splitlines(), first_line):
        low = line.lower()
        if any(not DUMMY_PAN.match(m.group(0)) for m in PAN.finditer(line)):
            found.append(Finding(where, n, "pan"))
        if any(not m.group(0).startswith(PLACEHOLDER_ISIN) for m in ISIN.finditer(line)):
            found.append(Finding(where, n, "isin"))
        if RUPEES.search(line) and not rupees_allowed(where):
            found.append(Finding(where, n, "rupee-amount"))
        if any(not SAFE_EMAIL.search(m.group(0)) for m in EMAIL.finditer(line)):
            found.append(Finding(where, n, "email"))
        if ACCOUNT.search(line) and ACCOUNT_CONTEXT.search(line):
            found.append(Finding(where, n, "account-number"))
        if any(t in low for t in terms):
            found.append(Finding(where, n, "deny-term"))
    if where.startswith(PUBLIC_DATA_DIR):
        found = [f for f in found if f.rule not in PUBLIC_DATA_RULES]
    return found


_HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)")


def scan_diff(diff, deny_terms):
    """Scan the lines a unified diff adds, reporting the new file's path and line number."""
    found, path, n = [], "?", 0
    for raw in diff.splitlines():
        if raw.startswith("+++ "):
            path = raw[4:].removeprefix("b/")
        elif raw.startswith("--- ") or raw.startswith("diff "):
            continue
        elif m := _HUNK.match(raw):
            n = int(m.group(1))
        elif raw.startswith("+"):
            found += scan_text(path, raw[1:], deny_terms, first_line=n)
            n += 1
        elif not raw.startswith("-"):
            n += 1
    return found


def scan_zip(path, data, deny_terms):
    """Scan every member of a recorded zip bundle (bytes decoded as UTF-8, errors ignored) by the same rules as diff text. A finding's
    `where` is `<zip path>!<member>`, so the fixtures-folder rules still apply. A file that is not a readable zip fails closed."""
    found = []
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for info in z.infolist():
                if not info.is_dir():
                    found += scan_text(f"{path}!{info.filename}", z.read(info).decode("utf-8", errors="ignore"), deny_terms)
    except (zipfile.BadZipFile, OSError, NotImplementedError, RuntimeError):
        found.append(Finding(path, 0, "unreadable-zip"))
    return found


def prose_spans(source):
    """{line: [(from_col, to_col)]} of a Python file that is comment or docstring text (found by Python's own parser)."""
    spans = {}
    lines = source.splitlines()
    try:
        for t in tokenize.generate_tokens(io.StringIO(source).readline):
            if t.type == tokenize.COMMENT:
                spans.setdefault(t.start[0], []).append((t.start[1], len(t.line.rstrip("\n"))))
        for node in ast.walk(ast.parse(source)):
            body = getattr(node, "body", None)
            if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and body:
                first = body[0]
                if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                    for n in range(first.lineno, first.end_lineno + 1):
                        start = first.col_offset if n == first.lineno else 0
                        end = first.end_col_offset if n == first.end_lineno else len(lines[n - 1])
                        spans.setdefault(n, []).append((start, end))
    except (SyntaxError, tokenize.TokenError, ValueError):
        return {}  # a file that does not parse is forgiven nothing
    return spans


def forgive_prose_rupees(findings, read):
    """Owner's change (5 Dec 2026, second): a rupee figure inside a Python comment or docstring is documentation, not data.
    Judged by column: a figure in code or a string on the same line as a comment still fails. Every other rule and file
    type is untouched. `read(path)` gives the file as the branch holds it."""
    cache = {}
    kept = []
    for f in findings:
        if f.rule == "rupee-amount" and f.where.endswith(".py"):
            if f.where not in cache:
                text = read(f.where)
                cache[f.where] = (text.splitlines(), prose_spans(text)) if text else ([], {})
            lines, spans = cache[f.where]
            if 0 < f.line <= len(lines):
                hits = list(RUPEES.finditer(lines[f.line - 1]))
                if hits and all(any(a <= m.start() and m.end() <= b for a, b in spans.get(f.line, [])) for m in hits):
                    continue
        kept.append(f)
    return kept


def scan_pr(title, body, diff, deny_terms, read=None):
    found = scan_text("title", title or "", deny_terms) + scan_text("body", body or "", deny_terms) + scan_diff(diff or "", deny_terms)
    return forgive_prose_rupees(found, read) if read else found
