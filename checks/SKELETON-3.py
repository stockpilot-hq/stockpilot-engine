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


def test_every_pane_ships_english_and_bengali_words_together():
    """A pane with no fixed words ships none; one that has words ships both languages (unused keys are a test failure)."""
    for pane in (WEB / "panes").iterdir():
        if not pane.is_dir():
            continue
        en = (WEB / "words" / f"{pane.name}.en.json").is_file()
        bn = (WEB / "words" / f"{pane.name}.bn.json").is_file()
        assert en == bn, f"{pane.name} has words in only one language"
