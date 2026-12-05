"""The Analyse Job on the stock pane's own inputs (its published Parts): with the fake model it stores a bilingual answer that keeps
the code's call; with no model it stores the code-only call and says why. Seam: `run_job` against a fake Worker."""
import io
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse_support import DAY, AnalyseWorker, door  # noqa: E402
from stockpilot.jobs.analyse import run  # noqa: E402
from stockpilot.runtime import run_job  # noqa: E402

INPUTS = {
    "name": "Abc Ltd",
    "call": {"verdict": "Sell", "chance": 0.31, "months": 3, "low": 90.0, "high": 120.0, "base_rate": 0.4,
             "sentences": [{"key": "why", "en": "It fell below its 200 day average.", "bn": "বাংলা"}]},
    "history": [{"date": f"d{i}", "close": 100 + i * 0.2} for i in range(300)],
    "news": [{"id": "s1", "title": "Plant shut for repairs", "direction": "bad", "why_en": "Output stops for a month."}],
}


def stored(monkeypatch, fake: bool):
    if fake:
        monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    else:
        monkeypatch.delenv("STOCKPILOT_FAKE_MODEL", raising=False)
        monkeypatch.delenv("CLAUDE_CODE_OAUTH_TOKEN", raising=False)
    w = AnalyseWorker(inputs=INPUTS)
    run_job("analyse", lambda ctx: run(ctx), door=door(w), subject="abc", day=DAY, out=io.StringIO())
    (row,) = w.calls_stored
    return row


def test_the_fake_model_answers_in_both_languages_and_keeps_the_codes_call(monkeypatch):
    row = stored(monkeypatch, fake=True)
    assert (row["symbol"], row["source"], row["call"], row["chance_pct"]) == ("ABC", "model", "avoid", 31)
    assert row["summary_en"] and row["summary_bn"] and row["reasons"][0]["text_bn"]


def test_with_no_model_the_codes_own_call_stands_and_says_why(monkeypatch):
    row = stored(monkeypatch, fake=False)
    assert (row["source"], row["call"], row["chance_pct"]) == ("code", "avoid", 31)
    assert row["summary_en"] is None and row["note"] == "no model token"


def test_a_finished_run_writes_its_answer_as_the_stocks_overlay_in_one_store_write(monkeypatch):
    import json

    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    w = AnalyseWorker(inputs=INPUTS)
    run_job("analyse", lambda ctx: run(ctx), door=door(w), subject="abc", day=DAY, out=io.StringIO())
    (put,) = w.screens_put
    assert put["key"] == "pointer:overlay:analyse.ABC"
    body = json.loads(put["body"])
    assert (body["symbol"], body["day"], body["call"], body["chance_pct"]) == ("ABC", DAY, "avoid", 31)
    assert body["summary_bn"] and body["stored_at"]
