"""A model stand-in with fixed answers, for runs that must use no Claude (PR CI, the full-stack run off `main`, v3.2 #298).

Switched on by `STOCKPILOT_FAKE_MODEL`; `run_claude` then answers from here and never starts the CLI. News briefs get one
valid tag per item (direction `good`, size `small`) for every stock the brief names. An Analyse brief (a prompt, then
`BRIEF:` and the brief's JSON) gets a valid bilingual answer that keeps the code's own call and chance. Any other brief gets
text that is not a call, so each Job's own checks reject it and its code-only answer stands."""
import json
import re

ENV = "STOCKPILOT_FAKE_MODEL"
NO_ANSWER = "FAKE MODEL: no answer"
NEWS_LINE = re.compile(r"^id:([^|\n]+)\|[^|\n]*\|[^|\n]*(?:\|stocks:([^\n|]*))?$", re.M)


ANALYSE_MARK = "\n\nBRIEF:\n"


def _analyse(brief: dict) -> str:
    return json.dumps({
        "call": brief["code"]["call"], "chance_pct": brief["code"]["chance_pct"],
        "summary_en": "Fixed fake-model answer.", "summary_bn": "নির্দিষ্ট নকল উত্তর।",
        "reasons": [{"text_en": "Fixed fake-model reason.", "text_bn": "নির্দিষ্ট নকল কারণ।", "evidence": brief["evidence"][:1]}],
        "risks": [{"text_en": "Prices can fall.", "text_bn": "দাম পড়তে পারে।"}]}, ensure_ascii=False)


def answer(brief: str) -> str:
    if ANALYSE_MARK in brief:
        return _analyse(json.loads(brief.split(ANALYSE_MARK, 1)[1]))
    items = NEWS_LINE.findall(brief)
    if not items:
        return NO_ANSWER
    return json.dumps([
        {"id": item_id, "touches": [
            {"symbol": s, "exchange": "NSE", "direction": "good", "size": "small",
             "why_en": "Fixed fake-model answer.", "why_bn": "নির্দিষ্ট নকল উত্তর।"}
            for s in symbols.split(",") if s]}
        for item_id, symbols in items], ensure_ascii=False)
