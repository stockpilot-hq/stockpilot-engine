"""R33 move: the byte-limited import, the write estimate, the dry run and the failure path.

The target is a real D1 client over a fake REST endpoint that runs the SQL in sqlite3, so the statements, the
migration records and the counts are the ones D1 would see. No network."""
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

import pytest

from stockpilot.jobs import move as mv
from stockpilot.jobs.backup.d1 import D1, MAX_STATEMENT_BYTES, statements

BN = "শেয়ারবাজারের খবর " * 120          # Bengali: 3 bytes a character
SCHEMA = [("001.sql", "create table calls (id integer primary key, note text); create index calls_note on calls(note);"),
          ("002.sql", "create table watchlist (symbol text primary key, note text) without rowid;")]
MON = datetime(2026, 11, 30, 6, 0, tzinfo=timezone.utc)       # a Monday in IST
SUN = datetime(2026, 11, 29, 6, 0, tzinfo=timezone.utc)


class Sqlite:
    """A D1 REST endpoint over sqlite3. Refuses a statement over the byte limit like D1 does."""
    def __init__(self):
        self.db = sqlite3.connect(":memory:")
        self.sent: list[str] = []

    def post(self, url, headers, body):
        q = json.loads(body)
        self.sent.append(q["sql"])
        if len(q["sql"].encode()) > 100_000:
            return {"success": False, "errors": ["SQLITE_TOOBIG"]}
        try:
            if q["params"] or q["sql"].lstrip().lower().startswith(("select", "pragma")):
                cur = self.db.execute(q["sql"], q["params"])
                names = [d[0] for d in cur.description or []]
                rows = [dict(zip(names, r)) for r in cur.fetchall()]
            else:
                self.db.executescript(q["sql"]) if q["sql"].count(";") > 1 else self.db.execute(q["sql"])
                rows = []
            self.db.commit()
        except sqlite3.Error as err:
            return {"success": False, "errors": [str(err)]}
        return {"success": True, "result": [{"results": rows}]}


def d1(site: Sqlite) -> D1:
    return D1("a", "b", "t", site.post)


def seed(site: Sqlite, rows):
    for _, sql in SCHEMA:
        site.db.executescript(sql)
    site.db.executemany("insert into calls (id, note) values (?, ?)", rows)
    site.db.execute("insert into watchlist values ('AAA', null)")
    site.db.commit()


def manifest_folder(tmp_path: Path, rows) -> tuple[Path, dict]:
    folder = tmp_path / "d1"
    folder.mkdir()
    data = {"calls": [{"id": i, "note": n} for i, n in rows], "watchlist": [{"symbol": "AAA", "note": None}]}
    for t, rs in data.items():
        (folder / f"{t}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs), encoding="utf-8")
    return folder, {t: {"rows": len(rs), "sha256": "x"} for t, rs in data.items()}


class Spy:
    def __init__(self):
        self.calls, self.reports = [], []

    def __call__(self, name):
        def f(*a):
            self.calls.append((name, *a))
        return f


def ports(tmp_path, rows, tgt: Sqlite, source: Sqlite, spy: Spy, now=SUN, **over):
    folder, manifest = manifest_folder(tmp_path, rows)
    base = dict(
        source=d1(source), target=d1(tgt), migrations=SCHEMA, snapshot=lambda: (folder, manifest),
        hold=spy("hold"), report=lambda d: spy.reports.append(json.loads(json.dumps(d))), now=lambda: now, day_jobs=5_000, used_today=lambda: 0,
        indexes=d1(source).indexes, set_origin=spy("origin"), get_origin=lambda: "https://old.example",
        set_live=spy("live"), health=spy("health"), dispatched=spy("dispatch"),
        set_variables=lambda a: [], give_secrets=spy("secrets"),
    )
    return mv.Ports(**{**base, **over})


def rows_of(n):
    return [(i, f"{BN}{i}") for i in range(1, n + 1)]


def test_statements_stay_under_60000_bytes_and_load_bengali_text_exactly():
    rows = [{"id": i, "note": f"{BN}{i}'s"} for i in range(1, 80)]
    out = list(statements("calls", rows))
    assert len(out) > 1 and all(len(sql.encode()) <= MAX_STATEMENT_BYTES for sql, _ in out)
    assert any(len(sql) < len(sql.encode()) // 2 + 2000 for sql, _ in out)       # the limit was bytes: 3 bytes a letter
    site = Sqlite()
    site.db.execute("create table calls (id integer primary key, note text)")
    for sql, params in out:
        site.db.execute(sql, params)
    assert site.db.execute("select count(*), min(note) from calls").fetchone() == (79, f"{BN}1's")


def test_a_row_longer_than_the_limit_goes_alone_with_its_text_bound():
    big = {"id": 1, "note": "অ" * 25_000}              # 75,000 bytes
    out = list(statements("calls", [{"id": 0, "note": "x"}, big, {"id": 2, "note": "y"}]))
    assert [len(p) for _, p in out] == [0, 2, 0]
    assert all(len(sql.encode()) <= MAX_STATEMENT_BYTES for sql, _ in out)


def test_estimate_counts_a_row_plus_one_per_index_and_what_it_deletes():
    est = mv.estimate({"calls": 10, "watchlist": 5}, {"calls": 2}, {"calls": 4}, pending_migrations=2)
    assert est["tables"] == {"calls": 14 * 3, "watchlist": 5} and est["total"] == 42 + 5 + 6


def test_refuses_past_80000_and_on_a_trading_day_without_room_for_the_days_jobs():
    with pytest.raises(mv.MoveError, match="80000"):
        mv.check_room(80_001, 0, 0, SUN)
    mv.check_room(65_000, 90_000, 5_000, SUN)                     # a Sunday: no Jobs to leave room for
    mv.check_room(65_000, 10_000, 5_000, MON)
    with pytest.raises(mv.MoveError, match="trading day"):
        mv.check_room(65_000, 40_000, 5_000, MON)
    with pytest.raises(mv.MoveError, match="could not be read"):
        mv.check_room(65_000, None, 5_000, MON)


def test_dry_run_restores_into_preview_and_passes_the_count_check_without_touching_the_door(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(30))
    doc = mv.move(ports(tmp_path, rows_of(30), dst, src, spy), "preview", "account2")
    assert doc["state"] == "ok" and doc["dry_run"] is True
    assert dst.db.execute("select count(*) from calls").fetchone() == (30,)
    assert dst.db.execute("select name from d1_migrations order by id").fetchall() == [("001.sql",), ("002.sql",)]
    assert not [c for c in spy.calls if c[0] in ("hold", "origin", "live", "secrets", "dispatch")]
    assert {s["id"]: s["state"] for s in doc["steps"]}["compare"] == "ok"
    assert all(len(s.encode()) <= MAX_STATEMENT_BYTES for s in dst.sent if s.startswith("insert"))


def test_migrations_run_first_and_only_the_missing_ones(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(3))
    dst.db.executescript(SCHEMA[0][1])
    dst.db.execute("create table d1_migrations (id integer primary key autoincrement, name text unique)")
    dst.db.execute("insert into d1_migrations (name) values ('001.sql')")
    mv.move(ports(tmp_path, rows_of(3), dst, src, spy), "preview", "account2")
    assert dst.db.execute("select name from d1_migrations order by id").fetchall() == [("001.sql",), ("002.sql",)]
    first_insert = next(i for i, s in enumerate(dst.sent) if s.startswith("insert into \"calls\""))
    assert any("without rowid" in s for s in dst.sent[:first_insert])


def test_a_real_move_runs_every_step_in_order_and_holds_off(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(5))
    doc = mv.move(ports(tmp_path, rows_of(5), dst, src, spy), "account1", "account2")
    assert doc["state"] == "ok"
    assert [c[:2] for c in spy.calls if c[0] in ("hold", "origin")] == [("hold", True), ("origin", "target"), ("hold", False)]
    assert [s["id"] for s in doc["steps"]] == list(mv.STEPS)
    assert ("live", "account2", False) in spy.calls and ("live", "account1", True) in spy.calls


def test_a_count_mismatch_leaves_the_front_door_alone_holds_off_and_names_the_table(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(5))

    class Lossy(D1):
        def replace(self, table, rows):
            super().replace(table, rows[:-1] if table == "calls" else rows)

    p = ports(tmp_path, rows_of(5), dst, src, spy, target=Lossy("a", "b", "t", dst.post))
    with pytest.raises(mv.MoveError, match="calls: 4 of 5"):
        mv.move(p, "account1", "account2")
    assert [c[0] for c in spy.calls if c[0] in ("origin", "live", "dispatch")] == []      # APP_ORIGIN unchanged
    assert [c[:2] for c in spy.calls if c[0] == "hold"] == [("hold", True), ("hold", False)]
    last = spy.reports[-1]
    assert last["state"] == "failed" and any(s["id"] == "compare" and s["state"] == "failed" and "calls" in s["detail"] for s in last["steps"])


def test_a_restore_over_the_limit_writes_nothing(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(3))
    p = ports(tmp_path, rows_of(3), dst, src, spy, indexes=lambda: {"calls": 40_000})
    with pytest.raises(mv.MoveError, match="80000"):
        mv.move(p, "account1", "account2")
    assert not any(s.startswith(("insert", "delete", "create")) for s in dst.sent)
    assert ("hold", False) in spy.calls and not [c for c in spy.calls if c[0] == "origin"]


def test_a_failed_health_read_puts_the_front_door_and_the_live_flags_back(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(2))

    def bad():
        raise mv.MoveError("The health read through the front door answered 502.")

    with pytest.raises(mv.MoveError, match="502"):
        mv.move(ports(tmp_path, rows_of(2), dst, src, spy, health=bad), "account1", "account2")
    origins = [c for c in spy.calls if c[0] == "origin"]
    assert origins == [("origin", "target"), ("origin", "https://old.example")]
    assert not [c for c in spy.calls if c[0] == "live"]                 # never reached
    assert spy.reports[-1]["state"] == "failed" and ("hold", False) in spy.calls


def test_a_dispatch_that_never_happens_reverts_everything_and_reports_owner_steps_it_could_not_undo(tmp_path):
    src, dst, spy = Sqlite(), Sqlite(), Spy()
    seed(src, rows_of(2))

    def none():
        raise mv.MoveError("no calendar run was dispatched")

    def stuck(account, on):
        if on and account == "account2":
            raise RuntimeError("cloudflare 500")
        spy.calls.append(("live", account, on))

    with pytest.raises(mv.MoveError, match="no calendar run"):
        mv.move(ports(tmp_path, rows_of(2), dst, src, spy, dispatched=none, set_live=stuck), "account1", "account2")
    assert ("origin", "https://old.example") in spy.calls
    assert ("live", "account1", False) in spy.calls
    assert spy.reports[-1]["owner_steps"] and "could not put back" in spy.reports[-1]["owner_steps"][0]


def test_moving_to_the_account_that_already_serves_is_refused(tmp_path):
    with pytest.raises(mv.MoveError, match="already serves"):
        mv.move(ports(tmp_path, [], Sqlite(), Sqlite(), Spy()), "account2", "account2")


def test_the_bot_key_must_be_pkcs8():
    from stockpilot.jobs.move.cloud import pkcs8
    assert pkcs8("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n")
    with pytest.raises(mv.MoveError, match="PKCS#8"):
        pkcs8("-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----")


def test_migration_files_and_day_budget_read_from_the_repo():
    from stockpilot.jobs.move.__main__ import day_jobs, migration_files
    names = [n for n, _ in migration_files()]
    assert names and names == sorted(names)
    assert day_jobs() > 1_000


def test_prove_dispatch_needs_a_run_to_appear():
    from stockpilot.jobs.move.cloud import Cloud
    seen = []

    def send(method, url, headers, body):
        seen.append((method, url))
        if url.endswith("/login/bot"):
            return 200, {"set-cookie": "__Host-sp=v1.x; Path=/"}, b"{}"
        if url.endswith("/api/job/press"):
            return 200, {}, b"{}"
        return 200, {}, json.dumps({"total_count": 0}).encode()

    cloud = Cloud(send, sleep=lambda s: None)
    with pytest.raises(mv.MoveError, match="no calendar run was dispatched"):
        cloud.prove_dispatch("https://t.example", "k", "gh", wait=30)

    def send_ok(method, url, headers, body):
        if "actions/workflows" in url:
            return 200, {}, json.dumps({"total_count": 1}).encode()
        return send(method, url, headers, body)

    Cloud(send_ok, sleep=lambda s: None).prove_dispatch("https://t.example", "k", "gh", wait=30)
