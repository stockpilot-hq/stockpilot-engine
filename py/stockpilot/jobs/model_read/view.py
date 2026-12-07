"""One stock's model view (#447): the brief the Analyse Job builds (public facts, price block, tagged news, the code's own forecast), the
Analyse prompt, and Analyse's checks on the answer. A refused, failed or missing answer is no view: nothing is kept and the stock stays
unread until its next trigger. The view is the model's own, dated and kept apart from the mechanical call; it never changes rank or Ideas (ADR 0028)."""
import json

from stockpilot.jobs.analyse import answer as checks
from stockpilot.jobs.analyse.brief import render
from stockpilot.model.client import NoModelToken
from stockpilot.model.kinds import model_for
from stockpilot.prompts import load

KIND = "model_read"  # the model kind (config/jobs.json): its own line in the Worker's answer gate


def read(brief: dict, ask) -> dict | None:
    """`ask(text) -> text`. The row's view columns, or None when the model's answer is missing or refused. NoModelToken passes through."""
    try:
        verdict = checks.verify(ask(render(brief, load("analyse"))), brief)
    except NoModelToken:
        raise
    except Exception:  # noqa: BLE001 - a failed call leaves the stock for its next trigger
        return None
    if not verdict.ok:
        return None
    form = verdict.form
    final = checks.final_call(form)
    return {"call": final["call"], "chance_pct": final["chance_pct"], "code_call": brief["code"]["call"], "code_chance_pct": brief["code"]["chance_pct"],
            "summary_en": form["summary_en"], "summary_bn": form["summary_bn"],
            "reasons_json": json.dumps(form["reasons"], ensure_ascii=False), "risks_json": json.dumps(form["risks"], ensure_ascii=False),
            "model": model_for(KIND)}
