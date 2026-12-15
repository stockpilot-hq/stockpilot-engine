"""model_read on the Job platform (ADR 0032): the model reads the Forecast's score and facts of the stocks the triggers pick, under the daily cap,
and writes reasons only (English and Bengali, every number in the facts) to the `model_reasons` history. It has no call or chance of its own and
never touches the calls, the rank or Ideas. Seams: `read` with a scripted model (what is kept and what is refused) and the platform's `run` on the
real recordings with the fake model and a seeded calls history and shards. No network, no Claude."""
import json
import shutil

import pytest
from helpers import REAL_ENV, REAL_START
from stockpilot.analysis import calls as call_rules
from stockpilot.jobs import model_read
from stockpilot.model import fake, reasons
from stockpilot.model.client import NoModelToken
from stockpilot.platform import Job, run
from stockpilot.platform.calls_history import CALLS, row
from stockpilot.platform.job import Output
from stockpilot.platform.publish import MODEL_TAG, ModelReader, publish_table, read_table
from stockpilot.platform.releases import DirReleases
from stockpilot.platform.screens import _keep_in_shards, current_screens

DAY, BEFORE = "2026-12-03", "2026-12-02"
CALL = {"verdict": "Weak", "chance": 0.35, "months": 3, "base_rate": 0.4, "score": 0.31, "contributions": {"momentum": 0.3}, "facts": {"m12": -12.5}}


def brief():
    return reasons.build("ABC", DAY, name="Abc Ltd", sector="Metals", call=CALL)


def said(en="It is down 12.5% in a year.", bn="এক বছরে ১২.৫% কমেছে।"):
    return json.dumps({"reasons": [{"text_en": en, "text_bn": bn}]}, ensure_ascii=False)


def test_a_checked_answer_becomes_reasons_in_both_languages_and_nothing_else():
    got = model_read.read(brief(), lambda prompt: said())
    assert set(got) == {"reasons_json", "model"} and got["model"] == "haiku"
    assert json.loads(got["reasons_json"]) == [{"text_en": "It is down 12.5% in a year.", "text_bn": "এক বছরে ১২.৫% কমেছে।"}]


@pytest.mark.parametrize("bad", ["not json", said(bn="no bengali"), said(en="It could reach 777 soon.", bn="শীঘ্রই ৭৭৭ ছুঁতে পারে।")])
def test_an_answer_the_checks_refuse_is_not_stored(bad):
    assert model_read.read(brief(), lambda prompt: bad) is None


def test_no_model_token_is_raised_so_the_job_stops_asking():
    def no_token(prompt):
        raise NoModelToken("none")

    with pytest.raises(NoModelToken):
        model_read.read(brief(), no_token)


def test_a_failing_model_call_leaves_the_stock_unread():
    def fails(prompt):
        raise RuntimeError("the model call failed")

    assert model_read.read(brief(), fails) is None


# ---- the whole Job on the real recordings, with the fake model ----

@pytest.fixture
def seeded(real_run, tmp_path):
    src, _ = real_run
    shutil.copytree(src.root, tmp_path, dirs_exist_ok=True)
    store = DirReleases(tmp_path)
    for name in [n for n in store.assets(MODEL_TAG) if n.startswith("calls.")]:  # the recorded run's own calls: this test seeds the calls history itself
        (tmp_path / MODEL_TAG / name).unlink()
    named = {r["isin"]: r["symbol"] for r in read_table(store, "prices_raw") if r["series"] == "EQ" and r["date"].isoformat() == DAY}
    isins = sorted(named)[:4]
    rows, bodies = [], {}
    # 0: verdict changed; 1: nothing happened; 2: verdict changed; 3: no chance today (too thin), so nothing to explain
    for n, isin in enumerate(isins):
        for day, verdict in ((DAY, "Weak" if n != 1 else "Hold"), (BEFORE, "Hold")):
            rows.append(row(date=day, isin=isin, symbol=named[isin], exchange="NSE", kind="forecast", horizon_days=63, verdict=verdict,
                            chance=None if n == 3 else 0.35 if verdict == "Weak" else 0.5, base_rate=0.4, sentences_json="[]"))
        bodies[named[isin]] = call_rules.call_body(named[isin], DAY, None if n == 3 else 0.35, 0.31, {"momentum": 0.3}, {"m12": -12.5}, 100, 0.4, thin=n == 3)
    publish_table(store, CALLS, rows, known_from=DAY)
    _keep_in_shards(store, "call", bodies)
    return store, isins, named


def read(store, tracked=None, token=True, notes=None, ask=None):
    mp = pytest.MonkeyPatch()
    mp.setattr(model_read, "asker", (lambda: ask or fake.answer) if token else _no_token)
    mp.setattr(model_read, "tracked", lambda master: tracked)
    try:
        reports = run([Job.from_module("model_read", model_read)], releases=store, env=REAL_ENV, start=REAL_START, end=DAY)
    finally:
        mp.undo()
    assert all(r.ok for r in reports), [r.error for r in reports]
    if notes is not None:
        notes.extend(str(v) for r in reports for k, v in r.notes.items() if k == "model_read")
    return read_table(store, "model_reasons")


def _no_token():
    raise NoModelToken("none")


def test_the_job_explains_the_stocks_whose_verdict_changed_and_keeps_the_reasons_dated(seeded):
    store, isins, _ = seeded
    got = {v["isin"]: v for v in read(store)}
    assert set(got) == {isins[0], isins[2]}  # the unchanged stock and the one with no chance are not read
    v = got[isins[0]]
    assert (str(v["date"]), v["tier"], v["triggers"], v["model"]) == (DAY, "action", "verdict changed", "haiku")
    assert json.loads(v["reasons_json"])[0]["text_bn"]
    assert not {"call", "chance_pct", "code_call", "summary_en"} & set(v)  # the model has no call or chance of its own


def test_the_daily_cap_holds_and_a_rerun_the_same_day_asks_for_nothing_more(seeded, monkeypatch):
    store, isins, _ = seeded
    monkeypatch.setattr(model_read, "RUN_CAP", 1)
    first = read(store)
    assert len(first) == 1 and first[0]["isin"] in (isins[0], isins[2])
    assert read(store) == first


def test_the_model_never_touches_the_calls_history(seeded):
    store, _, _ = seeded
    before = read_table(store, "calls")
    read(store)
    assert read_table(store, "calls") == before


def test_the_newest_reasons_go_into_the_stocks_shard_dated_and_no_view_section_remains(seeded):
    store, isins, named = seeded
    read(store)
    [section] = model_read.SECTIONS
    assert (section.key, section.section, section.stock) == ("stock", "reasons", True)
    body = section.build(ModelReader(store))[named[isins[0]]]
    assert (body["as_of"], body["symbol"], body["model"]) == (DAY, named[isins[0]], "haiku")
    assert body["reasons"][0]["text_en"] and body["reasons"][0]["text_bn"]
    assert set(body) == {"as_of", "symbol", "reasons", "model"}
    shards = [s for k, s in current_screens(store).items() if k.startswith("stock-")]
    entries = [e for s in shards for e in s["body"]["stocks"].values()]
    assert any(e.get("reasons", {}).get("as_of") == DAY for e in entries)
    assert not any("view" in e for e in entries)


def test_a_model_answer_citing_a_number_not_in_the_facts_is_not_stored(seeded):
    store, _, _ = seeded
    assert read(store, ask=lambda prompt: said(en="It will reach 777 soon.", bn="শীঘ্রই ৭৭৭ ছুঁবে।")) == []


def test_past_model_outputs_stay_stored(seeded):
    """The old Job's `model_views` rows are what the model said on those days: a run never wipes or rewrites them."""
    store, isins, _ = seeded
    old = Output(table="model_views", key=("date", "isin"), by_date=True,
                 columns={"date": "date", "isin": "string", "symbol": "string", "call": "string", "chance_pct": "int64", "summary_en": "string"})
    kept = [{"date": BEFORE, "isin": isins[0], "symbol": "OLD", "call": "buy", "chance_pct": 70, "summary_en": "said before"}]
    publish_table(store, old, kept)
    before = read_table(store, "model_views")
    assert len(before) == 1
    read(store)
    read(store)
    assert read_table(store, "model_views") == before


def test_every_tracked_stock_is_read_each_morning_though_nothing_happened_to_it(seeded):
    store, isins, _ = seeded
    got = {v["isin"]: v for v in read(store, tracked={isins[1]})}
    assert isins[1] in got and got[isins[1]]["tier"] == "daily" and got[isins[1]]["triggers"] == ""
    assert {isins[0], isins[2]} <= set(got)  # the triggered stocks are still read


def test_an_untracked_stock_with_no_trigger_is_not_read(seeded):
    store, isins, _ = seeded
    assert isins[1] not in {v["isin"] for v in read(store, tracked=set())}


def test_a_run_with_no_token_reads_nothing_and_says_how_many_it_would_have_read(seeded):
    store, isins, _ = seeded
    notes = []
    assert read(store, tracked={isins[1]}, token=False, notes=notes) == []
    assert any("would read 3 stocks" in n for n in notes), notes
