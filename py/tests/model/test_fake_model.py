"""The fake model (v3.2 #298): with STOCKPILOT_FAKE_MODEL set, `run_claude` answers from fixed text and never starts the CLI."""
import json

from stockpilot.model.client import run_claude
from stockpilot.prompts import load

PROMPT = load("news_tag") + "\n\n"


def boom(*a, **k):
    raise AssertionError("the CLI must not run")


def test_the_fake_model_needs_no_token_and_never_runs_the_cli(monkeypatch):
    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    monkeypatch.delenv("CLAUDE_CODE_OAUTH_TOKEN", raising=False)
    assert run_claude("anything", "haiku", run=boom)


def test_news_briefs_get_one_judgement_per_item_for_each_named_stock(monkeypatch):
    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    brief = PROMPT + "id:a1|Acme wins order|Reuters|stocks:ACME,BETA\nid:b2|Gold falls|PTI"
    got = json.loads(run_claude(brief, "haiku", run=boom))
    assert [g["id"] for g in got] == ["a1", "b2"]
    assert [t["symbol"] for t in got[0]["touches"]] == ["ACME", "BETA"]
    assert got[1]["touches"] == []
    assert got[0]["touches"][0]["direction"] == "good" and got[0]["touches"][0]["why_bn"]


def test_other_briefs_get_a_fixed_non_call_answer_so_the_code_only_call_stands(monkeypatch):
    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    assert run_claude("Analyse ACME", "haiku", run=boom) == "FAKE MODEL: no answer"


def test_an_analyse_brief_gets_a_valid_bilingual_answer_that_keeps_the_codes_call(monkeypatch):
    from stockpilot.jobs.analyse import answer as A
    from stockpilot.jobs.analyse.brief import build, render

    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    brief = build("ABC", "2026-12-03", history=[{"date": f"d{i}", "close": 100 + i} for i in range(80)], news=[],
                  call={"verdict": "Buy", "chance": 0.62, "sentences": []}, name="Abc Ltd")
    verdict = A.verify(run_claude(render(brief, load("analyse")), "haiku", run=boom), brief)
    assert verdict.ok, verdict.reasons
    assert verdict.form["call"] == "buy" and verdict.form["chance_pct"] == 62
