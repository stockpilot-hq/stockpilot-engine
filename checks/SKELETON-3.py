"""SKELETON-3: the web finds screens, panes and words files by folder; no area edits main.tsx."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web/src"


def test_main_discovers_panes_and_words_by_glob_and_imports_no_area():
    main = (WEB / "main.tsx").read_text()
    assert re.search(r'import\.meta\.glob(<[^>]*>)?\("\./panes/\*/index\.tsx"', main)
    assert re.search(r'import\.meta\.glob(<[^>]*>)?\("\./words/\*\.json"', main)
    area_imports = re.findall(r'from "\./(?:panes|words)/', main)
    assert area_imports == [], "main.tsx names an area, so adding one would edit it"


def test_every_pane_words_file_has_both_languages():
    """A pane with no words of its own ships no file; one that has words ships English and Bengali."""
    for pane in (WEB / "panes").iterdir():
        if not pane.is_dir():
            continue
        have = [(WEB / "words" / f"{pane.name}.{lang}.json").is_file() for lang in ("en", "bn")]
        assert have[0] == have[1], f"{pane.name} has words in one language only"
