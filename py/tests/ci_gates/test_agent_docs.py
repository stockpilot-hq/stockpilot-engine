"""Agent-facing docs stay true (owner, 11 Dec 2026): every path an agent doc names in backticks exists."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import agent_docs as ad  # noqa: E402

FILES = ["api/src/cron.ts", "py/stockpilot/platform/job.py", ".github/workflows/run.yml", "web/src/words/stock.bn.json"]


def test_a_named_path_that_exists_passes_whole_by_suffix_or_by_file_name():
    text = "See `api/src/cron.ts`, `platform/job.py`, `run.yml`, `.bn.json` and `py/stockpilot/`."
    assert ad.missing_paths(text, FILES) == []


def test_a_named_path_that_does_not_exist_fails():
    assert ad.missing_paths("copy `panekit/IndicesStrip.tsx` and read `docs/gone.md`", FILES) == ["panekit/IndicesStrip.tsx", "docs/gone.md"]


def test_code_words_routes_and_placeholders_are_not_paths():
    text = "`pnpm gen`, `/api/status`, `owner/repo`, `<area>.en.json`, `stock-NN`, `x.y`, `${day}T15:30`, `https://a.b/c.md`"
    assert ad.missing_paths(text, FILES) == []


def test_the_repos_agent_docs_name_only_paths_that_exist():
    assert ad.repo_missing_paths(ROOT) == []


def test_a_line_number_after_a_path_is_ignored_and_a_bare_folder_word_is_not_a_path():
    assert ad.missing_paths("see `api/src/cron.ts:42` and the `docs` folder", FILES) == []
