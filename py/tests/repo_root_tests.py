"""Which test files need the repo's `.github/` tree beside `py/`: found by reading the files, so the list cannot name one that is gone."""
from pathlib import Path


def repo_root_tests(tests: Path) -> list[str]:
    return sorted(p.relative_to(tests).as_posix() for p in tests.rglob("test_*.py") if ".github/" in p.read_text())
