"""The D1 backup and drill Jobs: fake source and target, a local bare git repo as the vault; no network."""
import json
import subprocess
from datetime import datetime, timedelta, timezone

import pytest

from stockpilot import vault
from stockpilot.jobs import backup as job

IST = timezone(timedelta(hours=5, minutes=30))
PASSWORD = "correct horse battery"


@pytest.fixture(scope="module")
def keys():
    return vault.create_keys(PASSWORD)


@pytest.fixture
def remote(tmp_path):
    path = tmp_path / "vault.git"
    subprocess.run(["git", "init", "-q", "--bare", str(path)], check=True)
    return str(path)


class FakeD1:
    def __init__(self, data):
        self.data = {t: [dict(r) for r in rows] for t, rows in data.items()}

    def tables(self):
        return list(self.data)

    def pages(self, table, size=2):
        rows = self.data[table]
        for i in range(0, len(rows), size):
            yield rows[i:i + size]

    def replace(self, table, rows):
        self.data[table] = [dict(r) for r in rows]

    def count(self, table):
        return len(self.data[table]) if table in self.data else None


DATA = {**{t: [] for t in job.REQUIRED}, "calls": [{"id": 1, "symbol": "AAA"}, {"id": 2, "symbol": "BBB"}, {"id": 3, "symbol": "CCC"}],
        "watchlist": [{"symbol": "AAA", "note": None}], "empty": []}
ROWS = {t: len(r) for t, r in DATA.items()}


class Sink:
    def __init__(self):
        self.reports, self.beats = [], []

    def report(self, body):
        self.reports.append(body)

    def beat(self, part, ok, error=None):
        self.beats.append((part, ok, error))


def test_backup_then_drill_round_trips_counts_and_checksums(tmp_path, remote, keys):
    out = Sink()
    got = job.backup(FakeD1(DATA), remote, keys, tmp_path / "w1", out.report, out.beat)
    assert got == ROWS
    assert out.beats == [("job.backup", True, None)]
    assert out.reports[0]["kind"] == "backup" and out.reports[0]["ok"] is True
    assert out.reports[0]["tables"]["calls"]["rows"] == 3

    target = FakeD1({t: [] for t in DATA})
    drill = Sink()
    result = job.drill(target, remote, PASSWORD, tmp_path / "w2", drill.report, drill.beat)
    assert result == {"ok": True, "tables": ROWS}
    assert target.data == DATA                       # None survives as null
    assert drill.beats == [("job.drill", True, None)]
    assert drill.reports[0]["kind"] == "drill" and drill.reports[0]["ok"] is True


def test_drill_names_the_table_whose_count_is_wrong_and_beats_red(tmp_path, remote, keys):
    job.backup(FakeD1(DATA), remote, keys, tmp_path / "w1", Sink().report, Sink().beat)

    class Lossy(FakeD1):
        def replace(self, table, rows):
            super().replace(table, rows[:-1] if table == "calls" else rows)

    sink = Sink()
    with pytest.raises(job.DrillError, match="calls"):
        job.drill(Lossy({t: [] for t in DATA}), remote, PASSWORD, tmp_path / "w2", sink.report, sink.beat)
    assert sink.beats[0][:2] == ("job.drill", False)
    assert sink.reports[0]["ok"] is False and "calls" in sink.reports[0]["detail"]


def test_drill_refuses_a_table_missing_from_the_target(tmp_path, remote, keys):
    job.backup(FakeD1(DATA), remote, keys, tmp_path / "w1", Sink().report, Sink().beat)
    sink = Sink()
    with pytest.raises(job.DrillError, match="watchlist"):
        job.drill(FakeD1({t: [] for t in DATA if t != "watchlist"}), remote, PASSWORD, tmp_path / "w2", sink.report, sink.beat)


def test_a_failed_backup_beats_red_and_pushes_nothing(tmp_path, remote, keys):
    class Broken(FakeD1):
        def pages(self, table, size=2):
            raise RuntimeError("D1 said 500")

    sink = Sink()
    with pytest.raises(RuntimeError):
        job.backup(Broken(DATA), remote, keys, tmp_path / "w", sink.report, sink.beat)
    assert sink.beats == [("job.backup", False, "D1 said 500")]
    assert not (tmp_path / "w").exists()             # plaintext never outlives the call


def test_work_folder_is_deleted_after_a_good_backup(tmp_path, remote, keys):
    job.backup(FakeD1(DATA), remote, keys, tmp_path / "w", Sink().report, Sink().beat)
    assert not (tmp_path / "w").exists()


def test_internal_tables_are_not_backed_up():
    assert not job.wanted("sqlite_sequence") and not job.wanted("_cf_KV") and not job.wanted("d1_migrations")
    assert job.wanted("calls")


def test_next_due_windows():
    now = datetime(2026, 11, 28, 2, 0, tzinfo=IST)
    assert job.DUE["job.backup"] == timedelta(days=1, hours=2)
    assert job.DUE["job.drill"] > timedelta(days=31)
    assert now.tzinfo is not None


def test_d1_rest_client_pages_and_quotes():
    import json as j

    from stockpilot.jobs.backup.d1 import D1
    sent = []

    def post(url, headers, body):
        q = j.loads(body)
        sent.append(q)
        rows = [{"k1": 1, "k2": 1}, {"k1": 1, "k2": 2}] if "where" not in q["sql"] else []
        if "pragma_table_info" in q["sql"]:   # a without-rowid table: its key is (k1, k2)
            rows = [{"name": "k1", "pk": 1}, {"name": "k2", "pk": 2}]
        return {"success": True, "result": [{"results": rows}]}

    d1 = D1("acct", "db", "tok", post)
    assert [len(p) for p in d1.pages('we"ird')] == [2]
    assert '"we""ird"' in sent[1]["sql"]
    assert 'order by "k1", "k2" limit' in sent[1]["sql"] and "rowid" not in sent[1]["sql"]   # rowid is HTTP 400 on without-rowid tables
    assert "offset" not in sent[1]["sql"]   # keyset paging: a page does not re-read the pages before it
    PAGE = __import__("stockpilot.jobs.backup.d1", fromlist=["PAGE"]).PAGE
    sent.clear()
    full = [{"k1": i} for i in range(PAGE)]
    seq = iter([full, [{"k1": PAGE}]])

    def post2(url, headers, body):
        q = j.loads(body)
        sent.append(q)
        rows = [{"name": "k1", "pk": 1}] if "pragma_table_info" in q["sql"] else next(seq)
        return {"success": True, "result": [{"results": rows}]}

    d1.post = post2
    assert [len(p) for p in d1.pages("t")] == [PAGE, 1]
    assert 'where ("k1") > (?)' in sent[-1]["sql"] and sent[-1]["params"] == [PAGE - 1]
    d1.post = post
    d1.replace("calls", [{"id": 1, "note": None}])
    assert sent[-1]["sql"] == 'insert into "calls" ("id", "note") values (1,NULL)' and sent[-1]["params"] == []   # literals, under 60,000 bytes
    with pytest.raises(RuntimeError):
        D1("a", "d", "t", lambda *_: {"success": False, "errors": ["no"]}).tables()


def _branches(remote):
    out = subprocess.run(["git", "-C", remote, "branch", "--format=%(refname:short)"], capture_output=True, text=True, check=True)
    return out.stdout.split()


def test_v3_writes_vault_v3_and_leaves_v2s_vault_alone(tmp_path, remote, keys, monkeypatch):
    monkeypatch.delenv("VAULT_BRANCH", raising=False)
    vault.push(tmp_path, remote, keys, [], branch="vault")          # v2's backup
    v2 = subprocess.run(["git", "-C", remote, "rev-parse", "vault"], capture_output=True, text=True, check=True).stdout
    job.backup(FakeD1(DATA), remote, keys, tmp_path / "w", Sink().report, Sink().beat)
    assert sorted(_branches(remote)) == ["vault", "vault-v3"]
    assert subprocess.run(["git", "-C", remote, "rev-parse", "vault"], capture_output=True, text=True, check=True).stdout == v2


def test_vault_push_uses_vault_branch_env_and_defaults_to_vault(tmp_path, remote, keys, monkeypatch):
    monkeypatch.setenv("VAULT_BRANCH", "other")
    vault.push(tmp_path, remote, keys, [])
    monkeypatch.delenv("VAULT_BRANCH")
    vault.push(tmp_path, remote, keys, [])
    assert sorted(_branches(remote)) == ["other", "vault"]
    vault.restore(remote, PASSWORD, tmp_path / "r", branch="other")


def test_v3_jobs_refuse_v2s_branch(monkeypatch):
    monkeypatch.setenv("VAULT_BRANCH", "vault")
    with pytest.raises(vault.VaultError):
        job.branch()


def test_backup_without_a_required_table_fails_and_pushes_nothing(tmp_path, remote, keys):
    sink = Sink()
    with pytest.raises(job.DrillError, match="watchlist"):
        job.backup(FakeD1({t: [] for t in DATA if t != "watchlist"}), remote, keys, tmp_path / "w", sink.report, sink.beat)
    assert _branches(remote) == [] and sink.beats[0][:2] == ("job.backup", False)


def test_drill_fails_on_a_backup_missing_a_required_table(tmp_path, remote, keys, monkeypatch):
    monkeypatch.setattr(job, "REQUIRED", ())                       # an old, incomplete backup
    job.backup(FakeD1({"calls": []}), remote, keys, tmp_path / "w1", Sink().report, Sink().beat)
    monkeypatch.undo()
    with pytest.raises(job.DrillError, match="not in the backup"):
        job.drill(FakeD1(DATA), remote, PASSWORD, tmp_path / "w2", Sink().report, Sink().beat)


def test_whole_run_from_the_workflow_environment(tmp_path, remote, keys, monkeypatch):
    """What the private workflow does: env in, `backup` out, with no git identity and no tags on the machine."""
    from stockpilot.io import Door
    from stockpilot.jobs.backup import __main__ as entry
    keys.save(tmp_path / "keys")
    posts = []
    door = Door("https://api.test", "ingest-key", lambda m, u, h, b: (posts.append((m, u, h, b)) or (200, {"ok": True})))
    monkeypatch.setattr(Door, "from_env", classmethod(lambda cls: door))
    monkeypatch.setattr(entry, "D1", lambda *a: FakeD1(DATA))
    monkeypatch.setattr(entry, "send_beat", lambda *a, **k: None)
    monkeypatch.setenv("HOME", str(tmp_path / "nohome"))
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", "/dev/null")
    monkeypatch.setenv("GIT_CONFIG_SYSTEM", "/dev/null")
    for k, v in {"VAULT_REMOTE": remote, "VAULT_KEYS": str(tmp_path / "keys"), "CF_ACCOUNT_ID": "a", "D1_PRODUCTION_ID": "d",
                 "CF_D1_READ_TOKEN": "t", "VAULT_PASSWORD": PASSWORD}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("VAULT_BRANCH", raising=False)
    assert entry.main(["x", "backup"]) == 0
    assert _branches(remote) == ["vault-v3"]
    assert [p[1] for p in posts] == ["https://api.test/api/backup"]
    body = json.loads(posts[0][3])
    assert body["kind"] == "backup" and body["ok"] is True and body["tables"]["calls"]["rows"] == 3
    # the restore proof on the same remote
    target = FakeD1({t: [] for t in DATA})
    monkeypatch.setattr(entry, "D1", lambda *a: target)
    monkeypatch.setenv("D1_PREVIEW_ID", "p")
    monkeypatch.setenv("CF_D1_PREVIEW_TOKEN", "t")
    assert entry.main(["x", "drill"]) == 0 and target.data == DATA


def test_a_report_that_does_not_arrive_makes_the_run_red(tmp_path, remote, keys, monkeypatch):
    from stockpilot.io import Door
    from stockpilot.jobs.backup import __main__ as entry
    keys.save(tmp_path / "keys")
    monkeypatch.setattr(Door, "from_env", classmethod(lambda cls: Door("https://api.test", "k", lambda *a: (500, None))))
    monkeypatch.setattr(entry, "D1", lambda *a: FakeD1(DATA))
    monkeypatch.setattr(entry, "send_beat", lambda *a, **k: None)
    for k, v in {"VAULT_REMOTE": remote, "VAULT_KEYS": str(tmp_path / "keys"), "CF_ACCOUNT_ID": "a", "D1_PRODUCTION_ID": "d",
                 "CF_D1_READ_TOKEN": "t"}.items():
        monkeypatch.setenv(k, v)
    assert entry.main(["x", "backup"]) == 1
