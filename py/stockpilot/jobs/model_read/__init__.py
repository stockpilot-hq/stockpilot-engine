"""model_read: the model writes the reasons for the Forecast of every holding, watched stock and top 20 Idea each morning, and of any other stock only
when something happened to it (spec #426, #447, #510, #641, ADR 0032). Before `stock_list` in the morning group.

`triggers.choose` picks the stocks from what the morning run just built (the tracked stocks and top Ideas every day; for the rest a verdict
changed, a large tagged story, new results or a filing, about to enter Ideas), in reading order, under the run's cap (`RUN_CAP`). For each the model
gets the Forecast's score and facts (the stock's `call` section, read back from the shards) and writes short reasons in English and Bengali, checked
so that every number appears in the facts (`reasons.verify`) -> model table `model_reasons`, one row per stock and day, kept as a record (ADR 0024):
a stock with no trigger keeps its last reasons, shown with their date. The model has no call or chance of its own. The table `model_views` that
the old Job wrote stays in the store as the record of what the model said. Each stock's newest reasons go into its shard as the `reasons` section.
A stock with no Forecast chance today is not read. The holdings and watchlist come from the Worker's signed `/api/ingest/tracked` (`tracked`);
the public record marks them no differently from a top Idea (tier `daily`). A refused or failed answer keeps nothing; no model token (a local run, a
pull request) asks nothing. A Job on the platform (ADR 0018); the model runs through the Worker's gate, with the owners' token (the protected
`models` environment)."""
import json
from dataclasses import dataclass
from datetime import date

from stockpilot.events.merge import SEP
from stockpilot.model import client as model_client
from stockpilot.model import reasons
from stockpilot.model.client import NoModelToken
from stockpilot.model.kinds import model_for
from stockpilot.platform.job import Extra, Output, Rows, Section
from stockpilot.platform.screens import stock_sections
from stockpilot.platform.tracked import tracked
from stockpilot.prompts import load

from . import triggers

KIND = "model_read"  # the model kind (config/jobs.json): its own line in the Worker's answer gate
AFTER = ("prices_nse", "master", "events", "news_tag", "forecast")
SOURCES: list = []
READS = ("master", "events", "news_tags")
ARROW_READS = {
    "calls": ("date", "isin", "symbol", "kind", "horizon_days", "verdict", "rank"),
    "results": ("isin", "filed_on"),
    "model_reasons": ("date", "isin"),
}
ARROW_DAYS = {"calls": 14, "model_reasons": 1}  # the last forecasts, today's earlier reads

RUN_CAP = 150  # stocks the model reads in one run, whatever else is due (Haiku; one gate row each). The daily reads come first, so the cap cuts triggered stocks first
COLUMNS = {"date": "date", "isin": "string", "symbol": "string", "tier": "string", "triggers": "string", "reasons_json": "string", "model": "string"}
OUTPUT = Output(table="model_reasons", key=("date", "isin"), columns=COLUMNS, by_date=True)  # a record: a day's file only gains rows (ADR 0024)


def asker():
    """`ask(text) -> text`: the model through the Worker's gate. A run with no Worker to ask asks nothing."""
    return model_client.gated_asker(KIND)


def read(brief: dict, ask) -> dict | None:
    """`ask(text) -> text`. The row's reasons columns, or None when the model's answer is missing or refused. NoModelToken passes through."""
    try:
        verdict = reasons.verify(ask(reasons.render(brief, load("reasons"))), brief)
    except NoModelToken:
        raise
    except Exception:  # noqa: BLE001 - a failed call leaves the stock for its next trigger
        return None
    if not verdict.ok:
        return None
    return {"reasons_json": json.dumps(verdict.form["reasons"], ensure_ascii=False), "model": model_for(KIND)}


def _tagged(tables) -> list[dict]:
    """Every story of the feed that is tagged to a stock, one row per (story, stock), newest first."""
    feed = {r["id"]: r for r in tables["events"] if not r["filing_kind"]}
    out = []
    for t in tables["news_tags"]:
        story = feed.get(t["id"])
        for tag in json.loads(t["tags"]) if story else []:
            out.append({"isin": tag["isin"], "size": tag["size"], "id": story["id"], "published_at": story["published_at"]})
    return sorted(out, key=lambda s: s["published_at"], reverse=True)


def _filings(tables) -> list[dict]:
    return [{"isin": i, "published_at": r["published_at"]} for r in tables["events"] if r["filing_kind"] for i in r["isins"].split(SEP) if i]


@dataclass(frozen=True)
class Selection:
    """What `transform` chose, for the summary line (`also`): how many stocks are due, and whether the owners' lists were known."""

    picks: int = 0
    known: bool = False


def _select(tables, calls: dict[str, dict]) -> tuple[str, list[dict], list[triggers.Pick], bool]:
    """(day, forecasts, the stocks to read in reading order, whether the owners' lists were known). Nothing is asked here. A stock whose Forecast
    has no chance today (too thin, no view) has nothing to explain and is left out."""
    rows = tables["calls"].to_pylist()
    forecasts = [r for r in rows if r["kind"] == "forecast"]
    if not forecasts:
        return "", [], [], False
    day = max(str(r["date"]) for r in forecasts)
    done = {r["isin"] for r in tables["model_reasons"].to_pylist() if str(r["date"]) == day}
    owned = tracked(tables["master"])
    picks = triggers.choose(
        forecasts=forecasts, ranks=[r for r in rows if r["kind"] == "rank"], stories=_tagged(tables),
        results=[r for r in tables["results"].to_pylist() if r["filed_on"]], filings=_filings(tables), day=day, cap=RUN_CAP, done=done,
        tracked=owned or set())
    explained = {p.isin for p in picks if (calls.get(p.symbol) or {}).get("chance") is not None and calls[p.symbol]["as_of"] == day}
    return day, forecasts, [p for p in picks if p.isin in explained], owned is not None


def transform(raw, tables):
    calls = stock_sections(tables.model.store, "call")
    day, forecasts, picks, known = _select(tables, calls)
    chosen = Selection(len(picks), known)
    if not picks:
        return Rows(info=chosen)
    try:
        ask = asker()
    except NoModelToken:
        return Rows(info=chosen)
    master = {m["isin"]: m for m in tables["master"]}
    out = []
    for pick in picks:
        who = master.get(pick.isin, {})
        brief = reasons.build(pick.symbol, day, name=who.get("name") or "", sector=who.get("industry") or "", call=calls[pick.symbol])
        try:
            got = read(brief, ask)
        except NoModelToken:
            break
        if got:
            out.append({"date": date.fromisoformat(day), "isin": pick.isin, "symbol": pick.symbol, "tier": pick.tier, "triggers": ", ".join(pick.triggers), **got})
    return Rows(out, chosen)


def _reasons(model) -> dict[str, dict]:
    """The `reasons` section of every stock the model has explained: its newest reasons, dated (symbol -> body)."""
    newest = {r["isin"]: r for r in sorted(model.rows("model_reasons", ["date", "isin", "symbol", "reasons_json", "model"]), key=lambda r: r["date"])}
    return {r["symbol"]: {"as_of": r["date"].isoformat(), "symbol": r["symbol"], "reasons": json.loads(r["reasons_json"]), "model": r["model"]} for r in newest.values()}


SECTIONS = (Section("stock", "reasons", _reasons, stock=True),)


def also(rows, raw, tables):
    """The summary line: stocks explained, or, where no read was made (no model token: a dry run, a pull request), how many a real run would read."""
    chosen: Selection = rows.info
    would, lists = chosen.picks, "" if chosen.known else "; holdings and watchlist not read here"
    if not rows and would:
        return Extra(notes={"model_read": f"would read {would} stocks (no model token{lists})"})
    return Extra(notes={"model_read": f"{len(rows)} stocks explained by the model of {would} due ({', '.join(sorted({r['tier'] for r in rows})) or 'none'}){lists}"})
