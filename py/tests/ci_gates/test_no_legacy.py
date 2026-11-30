"""No-legacy gate (v3.2 #295): v2's `legacy/` tree is gone, and no tracked source file imports from or names a path in it."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import no_legacy  # noqa: E402


def write(root, rel, text="x"):
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)
    return rel


def test_a_file_under_legacy_fails(tmp_path):
    rel = write(tmp_path, "legacy/web/app.js")
    assert [str(f) for f in no_legacy.scan_files(tmp_path, [rel])] == ["legacy/web/app.js: file under legacy/"]


def test_a_source_that_imports_from_legacy_fails(tmp_path):
    ts = write(tmp_path, "api/a.ts", 'import { x } from "../../legacy/web/lib/x";\n')
    py = write(tmp_path, "py/a.py", 'p = ROOT / "legacy/workflows/a.yml"\n')
    yml = write(tmp_path, ".github/workflows/a.yml", "run: cat legacy/web/package.json\n")
    assert sorted(f.path for f in no_legacy.scan_files(tmp_path, [ts, py, yml])) == sorted([ts, py, yml])


def test_clean_sources_and_the_word_legacy_pass(tmp_path):
    ok = write(tmp_path, "api/b.ts", "// a legacy id, not a path\nconst legacyPeople = 1;\n")
    md = write(tmp_path, "docs/x.md", "legacy/ was deleted\n")
    assert no_legacy.scan_files(tmp_path, [ok, md]) == []


def test_the_repo_is_clean():
    assert no_legacy.scan_files(ROOT, no_legacy.tracked_files(ROOT)) == []
