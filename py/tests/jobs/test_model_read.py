"""model_read on the Job platform (#447): the model reads the stocks the triggers pick, under the daily cap, and writes its own dated view
(English and Bengali) to the `model_views` history. It never touches the rank, the calls or Ideas. Seams: `view.read` with a scripted model
(what is kept and what is refused) and the platform's `run` on the real recordings with the fake model and a seeded calls history.
No network, no Claude."""
import json
import shutil

import pytest
from helpers import REAL_ENV, REAL_START
from stockpilot.jobs import model_read
from stockpilot.jobs.analyse.brief import build
from stockpilot.jobs.model_read import view
from stockpilot.model import fake
from stockpilot.model.client import NoModelToken
from stockpilot.platform import Job, run
from stockpilot.platform.calls_history import CALLS, row
from stockpilot.platform.publish import ModelReader, publish_table, read_table
from stockpilot.platform.releases import DirReleases

DAY, BEFORE = "2026-12-03", "2026-12-02"
CALL = {"verdict": "Weak", "chance": 0.35, "months": 3, "low": 90.0, "high": 120.0, "base_rate": 0.4,
        "sentences": [{"en": "It fell below its 200 day average."}]}
HISTORY = [{"date": f"d{i}", "close": 100 + i * 0.2} for i in range(300)]


def brief():
    return build("ABC", DAY, history=HISTORY, news=[], call=CALL, name="Abc Ltd")


def good(**over):
    form = {"call": "avoid", "chance_pct": 35, "summary_en": "Weak, and it fell below its 200 day average.",
            "summary_bn": "দুর্বল, ২০০ দিনের গড়ের নিচে নেমেছে।",
            "reasons": [{"text_en": "It fell below its 200 day average.", "text_bn": "এটি ২০০ দিনের গড়ের নিচে নেমেছে।", "evidence": ["call"]}],
            "risks": [{"text_en": "Prices can fall further.", "text_bn": "দাম আরও পড়তে পারে।"}]}
    return json.dumps({**form, **over}, ensure_ascii=False)


def test_a_checked_answer_becomes_the_models_own_view_with_both_languages():
    got = view.read(brief(), lambda prompt: good())
    assert (got["call"], got["chance_pct"], got["code_call"], got["code_chance_pct"]) == ("avoid", 35, "avoid", 35)
    assert got["summary_en"] and got["summary_bn"] and json.loads(got["reasons_json"])[0]["text_bn"]


def test_the_model_may_disagree_with_the_code_when_it_cites_evidence():
    got = view.read(brief(), lambda prompt: good(call="watch", chance_pct=45, moved_because="The plant restart is not in the numbers."))
    assert (got["call"], got["code_call"]) == ("watch", "avoid")


@pytest.mark.parametrize("bad", ["not json", good(summary_bn="no bengali"), good(call="watch"), good(summary_en="It could reach 777 soon.")])
def test_an_answer_the_checks_refuse_is_not_a_view(bad):
    assert view.read(brief(), lambda prompt: bad) is None


def test_no_model_token_is_raised_so_the_job_stops_asking():
    def no_token(prompt):
        raise NoModelToken("none")

    with pytest.raises(NoModelToken):
        view.read(brief(), no_token)


def test_a_failing_model_call_leaves_the_stock_unread():
    def fails(prompt):
        raise RuntimeError("the model call failed")

    assert view.read(brief(), fails) is None


# ---- the whole Job on the real recordings, with the fake model ----

@pytest.fixture
def seeded(real_run, tmp_path):
    src, _ = real_run
    shutil.copytree(src.root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    isins = sorted({r["isin"] for r in read_table(store, "prices_raw") if r["series"] == "EQ" and r["date"].isoformat() == DAY})[:3]
    rows = []
    for isin, today, before in ((isins[0], "Weak", "Hold"), (isins[1], "Hold", "Hold"), (isins[2], "Weak", "Hold")):
        for day, verdict in ((DAY, today), (BEFORE, before)):
            rows.append(row(date=day, isin=isin, symbol=isin, exchange="NSE", kind="forecast", horizon_days=63, verdict=verdict, chance=0.35 if verdict == "Weak" else 0.5,
                            sell_at_once_at=90.0, could_rise_to=120.0, base_rate=0.4, sentences_json="[]"))
    publish_table(store, CALLS, rows, known_from=DAY)
    return store, isins


def read(store, tracked=None, token=True, notes=None):
    mp = pytest.MonkeyPatch()
    mp.setattr(model_read, "asker", (lambda: fake.answer) if token else _no_token)
    mp.setattr(model_read, "tracked", lambda master: tracked)
    try:
        reports = run([Job.from_module("model_read", model_read)], releases=store, env=REAL_ENV, start=REAL_START, end=DAY)
    finally:
        mp.undo()
    assert all(r.ok for r in reports), [r.error for r in reports]
    if notes is not None:
        notes.extend(str(v) for r in reports for k, v in r.notes.items() if k == "model_read")
    return read_table(store, "model_views")


def _no_token():
    raise NoModelToken("none")


def test_the_job_reads_the_stocks_whose_verdict_changed_and_keeps_the_view_dated(seeded):
    store, isins = seeded
    views = {v["isin"]: v for v in read(store)}
    assert {isins[0], isins[2]} <= set(views) and isins[1] not in views
    v = views[isins[0]]
    assert (str(v["date"]), v["tier"], v["triggers"], v["call"]) == (DAY, "action", "verdict changed", "avoid")
    assert v["summary_en"] and v["summary_bn"] and v["model"] == "haiku"


def test_the_daily_cap_holds_and_a_rerun_the_same_day_asks_for_nothing_more(seeded, monkeypatch):
    store, isins = seeded
    monkeypatch.setattr(model_read, "RUN_CAP", 1)
    first = read(store)
    assert len(first) == 1 and first[0]["isin"] in (isins[0], isins[2]) and first[0]["tier"] in ("daily", "action")  # one of the two stocks whose verdict changed
    assert read(store) == first


def test_the_model_never_touches_the_calls_history(seeded):
    store, _ = seeded
    before = read_table(store, "calls")
    read(store)
    assert read_table(store, "calls") == before


def test_the_models_latest_read_goes_into_the_stocks_shard_dated_with_the_two_views_mark(seeded):
    """#459: the `view` section of a stock holds the model's read in both languages, its day, and whether it disagrees with the mechanical call."""
    from stockpilot.platform.screens import current_screens

    store, isins = seeded
    views = {v["isin"]: v for v in read(store)}
    [section] = model_read.SECTIONS
    assert (section.key, section.section, section.stock) == ("stock", "view", True)
    built = section.build(ModelReader(store))
    body = built[views[isins[0]]["symbol"]]
    assert (body["as_of"], body["call"], body["code_call"], body["two_views"]) == (DAY, "avoid", "avoid", False)
    assert body["summary_en"] and body["summary_bn"] and body["reasons"][0]["text_bn"] and body["risks"][0]["text_en"]
    assert "evidence" not in body["reasons"][0]
    shards = [s for k, s in current_screens(store).items() if k.startswith("stock-")]
    assert any(e.get("view", {}).get("as_of") == DAY for s in shards for e in s["body"]["stocks"].values())


def test_every_tracked_stock_is_read_each_morning_though_nothing_happened_to_it(seeded):
    store, isins = seeded
    views = {v["isin"]: v for v in read(store, tracked={isins[1]})}
    assert isins[1] in views and views[isins[1]]["tier"] == "daily" and views[isins[1]]["triggers"] == ""
    assert {isins[0], isins[2]} <= set(views)  # the triggered stocks are still read


def test_an_untracked_stock_with_no_trigger_is_not_read(seeded):
    store, isins = seeded
    assert isins[1] not in {v["isin"] for v in read(store, tracked=set())}


def test_a_run_with_no_token_reads_nothing_and_says_how_many_it_would_have_read(seeded):
    store, isins = seeded
    notes = []
    assert read(store, tracked={isins[1]}, token=False, notes=notes) == []
    assert any("would read 3 stocks" in n for n in notes), notes


def test_the_tracked_stocks_come_from_the_workers_signed_read_symbols_placed_through_the_master_list():
    from stockpilot.io import Door

    seen = []

    def transport(method, url, headers, body):
        seen.append((method, url, bool(headers.get("x-signature"))))
        return 200, {"symbols": ["AAA", "NOPE"], "isins": ["isin-b"]}

    master = [{"nse_symbol": "AAA", "isin": "isin-a", "delisted_on": None}, {"nse_symbol": "ZZZ", "isin": "isin-z", "delisted_on": None}]
    assert model_read.tracked(master, Door("https://w", "key", transport)) == {"isin-a", "isin-b"}
    assert seen == [("GET", "https://w/api/ingest/tracked", True)]


def test_without_a_worker_the_owners_lists_are_unknown(monkeypatch):
    monkeypatch.delenv("STOCKPILOT_API_URL", raising=False)
    assert model_read.tracked([]) is None
