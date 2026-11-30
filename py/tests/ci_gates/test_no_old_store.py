"""No-old-store gate (v3.2 #306): `dataset_rows`, `held_rows` and the tables the old store's Jobs filled are dropped, so no
tracked source may name the first two or read the rest. Migrations may (they are how the tables went), and so may the
tests that prove the move."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools"))
from gates import no_old_store  # noqa: E402


def scan(tmp_path, rel, text):
    p = tmp_path / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text)
    return [str(f) for f in no_old_store.scan_files(tmp_path, [rel])]


def test_a_source_that_names_the_old_row_store_fails(tmp_path):
    found = scan(tmp_path, "api/src/a.ts", 'db.prepare("select body from dataset_rows where dataset = ?");\n')
    assert found == ["api/src/a.ts:1: names dataset_rows, the dropped row store"]
    assert scan(tmp_path, "py/a.py", 'q = "insert into held_rows values (1)"\n') == ["py/a.py:1: names held_rows, the dropped row store"]
    assert scan(tmp_path, ".github/workflows/a.yml", "run: sqlite3 x 'select * from dataset_rows'\n")


def test_a_read_of_a_dropped_v2_table_fails_in_the_worker_code(tmp_path):
    for sql in ("select * from universe where symbol = ?", "insert into facts (id) values (?)", "update funds set nav = 1",
                "select 1 from a join list_rows l on 1"):
        assert scan(tmp_path, "api/src/b.ts", f'prepare("{sql}");\n'), sql
    assert scan(tmp_path, "api/src/b.ts", '  .prepare(`\n    select x\n    from calendar\n  `)\n')
    assert scan(tmp_path, "api/drizzle/x.ts", 'export const t = sqliteTable("news_items", {});\n')


def test_the_same_words_elsewhere_pass(tmp_path):
    # Python keeps its own local store with tables of these names; prose and comments say "from the universe" freely.
    assert scan(tmp_path, "py/stockpilot/store.py", 'db.execute("select * from funds")\n') == []
    assert scan(tmp_path, "api/src/c.ts", "// reads the funds Part, not from funds\nconst universe = await readRows(ctx, 'universe');\n") == []
    assert scan(tmp_path, "api/src/d.ts", 'await readDataset(ctx, "facts"); // from facts of the night\n') == []
    assert scan(tmp_path, "docs/x.md", "dataset_rows was dropped; select from universe\n") == []


def test_migrations_and_the_proof_of_the_move_may_name_them(tmp_path):
    assert scan(tmp_path, "api/src/x/migrations/20261130230000_drop.sql", "drop table dataset_rows;\ninsert into t select 1 from facts;\n") == []
    assert scan(tmp_path, "api/migrate/drop-old-store.test.ts", 'insert into dataset_rows values (1)\n') == []


def test_the_repo_is_clean():
    assert no_old_store.scan_files(ROOT, no_old_store.tracked_files(ROOT)) == []
