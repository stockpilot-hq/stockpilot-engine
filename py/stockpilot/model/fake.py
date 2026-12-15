"""A model stand-in with fixed answers, for runs that must use no Claude (PR CI, the full-stack run off `main`, v3.2 #298).

Switched on by `STOCKPILOT_FAKE_MODEL`; `run_claude` then answers from here and never starts the CLI. News briefs get one
valid tag per item (direction `good`, size `small`) for every stock the brief names. A reasons brief (a prompt, then
`BRIEF:` and the brief's JSON) gets one valid bilingual reason that cites no number. Any other brief gets
text that is not a call, so each Job's own checks reject it and its code-only answer stands."""
import json
import re

ENV = "STOCKPILOT_FAKE_MODEL"
NO_ANSWER = "FAKE MODEL: no answer"
NEWS_LINE = re.compile(r"^id:([^|\n]+)\|[^|\n]*\|[^|\n]*(?:\|stocks:([^\n|]*))?$", re.M)


BRIEF_MARK = "\n\nBRIEF:\n"


def _reasons() -> str:
    return json.dumps({"reasons": [{"text_en": "Fixed fake-model reason.", "text_bn": "নির্দিষ্ট নকল কারণ।"}]}, ensure_ascii=False)


def answer(brief: str) -> str:
    if BRIEF_MARK in brief:
        return _reasons()
    items = NEWS_LINE.findall(brief)
    if not items:
        return NO_ANSWER
    return json.dumps([
        {"id": item_id, "touches": [
            {"symbol": s, "exchange": "NSE", "direction": "good", "size": "small",
             "why_en": "Fixed fake-model answer.", "why_bn": "নির্দিষ্ট নকল উত্তর।"}
            for s in symbols.split(",") if s]}
        for item_id, symbols in items], ensure_ascii=False)
