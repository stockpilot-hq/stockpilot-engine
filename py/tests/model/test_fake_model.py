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
    assert run_claude("Some other brief", "haiku", run=boom) == "FAKE MODEL: no answer"


def test_a_reasons_brief_gets_a_valid_bilingual_answer_that_cites_no_number(monkeypatch):
    from stockpilot.model import reasons

    monkeypatch.setenv("STOCKPILOT_FAKE_MODEL", "1")
    brief = reasons.build("ABC", "2026-12-03", name="Abc Ltd", sector="Metals", call={"verdict": "Buy", "chance": 0.62, "facts": {"m12": 31.4}})
    verdict = reasons.verify(run_claude(reasons.render(brief, load("reasons")), "haiku", run=boom), brief)
    assert verdict.ok, verdict.reasons
