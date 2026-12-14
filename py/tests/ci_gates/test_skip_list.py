"""The skip list for tests that read the repo's `.github/` tree names only tests that exist, because it is built from the files."""
from pathlib import Path

from repo_root_tests import repo_root_tests

TESTS = Path(__file__).resolve().parents[1]


def test_the_skip_list_names_only_test_files_that_exist_and_every_one_that_reads_the_github_tree():
    named = repo_root_tests(TESTS)
    assert named and all((TESTS / name).is_file() for name in named)
    assert "platform/test_dry_run.py" in named
    assert "ci_gates/test_agent_docs.py" in named


def test_a_test_file_joins_the_list_when_it_reads_the_github_tree_and_leaves_when_it_does_not(tmp_path):
    (tmp_path / "a").mkdir()
    (tmp_path / "a" / "test_reads.py").write_text('wf = root / ".github/workflows/run.yml"\n')
    (tmp_path / "a" / "test_pure.py").write_text("assert True\n")
    (tmp_path / "helpers.py").write_text('".github/"\n')  # not a test file
    assert repo_root_tests(tmp_path) == ["a/test_reads.py"]
    (tmp_path / "a" / "test_reads.py").unlink()
    assert repo_root_tests(tmp_path) == []
