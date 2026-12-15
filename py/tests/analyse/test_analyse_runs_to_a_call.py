"""Analyse runs to a call on made-up data, and its report says so."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from analyse_support import AnalyseWorker, good_answer, run_analyse


def test_analyse_runs_to_a_call_on_made_up_data(monkeypatch):
    w = AnalyseWorker()
    monkeypatch.setattr("stockpilot.model.client.run_claude", lambda prompt, model, **kw: json.dumps(good_answer()))
    rep = run_analyse(w, "abc")
    assert rep.ok
    (stored,) = w.calls_stored
    assert stored["symbol"] == "ABC" and stored["source"] == "model" and stored["call"] == "buy"
    assert stored["summary_en"] and stored["summary_bn"]
    assert rep.notes["result"] == "ABC buy, 62%, from model"
