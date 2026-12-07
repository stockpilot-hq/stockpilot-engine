"""model_read: the model reads the stocks that need it, never all of them (spec #426, #447, ADR 0028). Before `stock_list` in the morning group.

`triggers.choose` picks the stocks from what the morning run just built (a verdict changed, a level crossed, a large tagged story, new results
or a filing, about to enter Ideas), in reading order, under the day's cap. For each the model gets the mechanical numbers and the stock's news
(Analyse's brief, `view`) and writes its own view with English and Bengali text -> model table `model_views`, one row per stock and day, kept
as a record (ADR 0024): a stock with no trigger keeps its last read, shown with its date. The view is scored apart and never moves the rank,
the calls or Ideas. Each stock's newest read goes into its shard as the `view` section, dated, with the "two views" mark (#459, `two_views`).
A stock with no mechanical forecast today is not read. The owners' holdings and watchlist are not known here: the
Worker's owner read raises those stocks on Today. A refused or failed answer keeps nothing; no model token (a local run, a pull request) asks
nothing. A Job on the platform (ADR 0018); the model runs through the Worker's gate, with the owners' token (the protected `models` environment)."""
import json
from datetime import date

import pyarrow.compute as pc

from stockpilot.jobs.analyse.brief import FACT_KEYS, build
from stockpilot.jobs.news_tag import SEP
from stockpilot.jobs.stock_chart import ACTION_COLUMNS, COLUMNS as PRICE_COLUMNS, actions_of, adjustment, one_per_day
from stockpilot.jobs.prices_nse import PRICED_SERIES
from stockpilot.model import client as model_client
from stockpilot.model.client import NoModelToken
from stockpilot.platform.job import Extra, Output, Section

from . import triggers, two_views, view

AFTER = ("prices_nse", "master", "events", "news_tag", "stock_call", "rank")
SOURCES: list = []
READS = ("master", "events", "news_tags")
ARROW_READS = {
    "calls": ("date", "isin", "symbol", "kind", "horizon_days", "verdict", "chance", "base_rate", "low", "high", "up_at", "down_at",
              "sell_at_once_at", "could_rise_to", "sentences_json", "rank"),
    "prices_raw": tuple(PRICE_COLUMNS),
    "results": ("isin", "filed_on"),
    "fundamentals": ("isin", "field", "number"),
    "corporate_actions": tuple(ACTION_COLUMNS),
    "model_views": ("date", "isin"),
}
ARROW_DAYS = {"calls": 14, "prices_raw": 420, "model_views": 1}  # the last forecasts, the year of closes the price block reads, today's earlier reads

DAILY_CAP = 30  # stocks the model reads a day, whatever the triggers say (Haiku; one gate row each)
STORIES_SHOWN = 8
COLUMNS = {"date": "date", "isin": "string", "symbol": "string", "tier": "string", "triggers": "string", "call": "string", "chance_pct": "int64",
           "code_call": "string", "code_chance_pct": "int64", "summary_en": "string", "summary_bn": "string", "reasons_json": "string",
           "risks_json": "string", "model": "string"}
OUTPUT = Output(table="model_views", key=("date", "isin"), columns=COLUMNS, by_date=True)  # a record: a day's file only gains rows (ADR 0024)


def asker():
    """`ask(text) -> text`: the model through the Worker's gate. A run with no Worker to ask asks nothing."""
    return model_client.gated_asker(view.KIND)


def _tagged(tables) -> list[dict]:
    """Every story of the feed that is tagged to a stock, one row per (story, stock), newest first."""
    feed = {r["id"]: r for r in tables["events"] if not r["filing_kind"]}
    out = []
    for t in tables["news_tags"]:
        story = feed.get(t["id"])
        for tag in json.loads(t["tags"]) if story else []:
            out.append({"isin": tag["isin"], "size": tag["size"], "direction": tag["direction"], "why_en": tag["why_en"], "id": story["id"],
                        "title": story["title"], "published_at": story["published_at"]})
    return sorted(out, key=lambda s: s["published_at"], reverse=True)


def _filings(tables) -> list[dict]:
    return [{"isin": i, "published_at": r["published_at"]} for r in tables["events"] if r["filing_kind"] for i in r["isins"].split(SEP) if i]


def _day_prices(prices, day: str) -> dict[str, tuple[float, float]]:
    """isin -> (close, previous close) on `day`, from the main series where a stock has several."""
    today = prices.filter(pc.equal(prices["date"], date.fromisoformat(day))).to_pylist()
    out: dict[str, tuple[float, float]] = {}
    for r in sorted((r for r in today if r["series"] in PRICED_SERIES and r["close"] and r["prev_close"]), key=lambda r: PRICED_SERIES.index(r["series"])):
        out.setdefault(r["isin"], (r["close"], r["prev_close"]))
    return out


def _brief(pick: triggers.Pick, day: str, forecast: dict, tables, stories: list[dict], actions: dict[str, list[dict]]) -> dict:
    rows = tables["prices_raw"].filter(pc.equal(tables["prices_raw"]["isin"], pick.isin)).to_pylist()
    days = one_per_day(rows)
    factor = adjustment(days, actions_of(rows, actions)) if days else []
    master = next((m for m in tables["master"] if m["isin"] == pick.isin), {})
    figures = {r["field"]: r["number"] for r in tables["fundamentals"].filter(pc.equal(tables["fundamentals"]["isin"], pick.isin)).to_pylist() if r["number"] is not None}
    if figures.get("market_cap") is not None:
        figures["market_cap_cr"] = round(figures["market_cap"] / 1e7)
    return build(pick.symbol, day, facts={**{k: figures[k] for k in FACT_KEYS if k in figures}, "name": master.get("name") or "", "sector": master.get("industry") or ""},
                 history=[{"date": str(d["date"]), "close": d["close"] * f} for d, f in zip(days, factor)],
                 news=[{"id": s["id"], "title": s["title"], "direction": s["direction"], "size": s["size"], "why_en": s["why_en"]} for s in stories[:STORIES_SHOWN]],
                 call={"verdict": forecast["verdict"], "chance": forecast["chance"], "months": (forecast["horizon_days"] or 0) // 21, "low": forecast["low"],
                       "high": forecast["high"], "base_rate": forecast["base_rate"], "sentences": json.loads(forecast["sentences_json"] or "[]")},
                 name=master.get("name") or "")


def transform(raw, tables):
    calls = tables["calls"].to_pylist()
    forecasts = [r for r in calls if r["kind"] == "forecast"]
    if not forecasts:
        return []
    day = max(str(r["date"]) for r in forecasts)
    done = {r["isin"] for r in tables["model_views"].to_pylist() if str(r["date"]) == day}
    stories = _tagged(tables)
    picks = triggers.choose(
        forecasts=forecasts, ranks=[r for r in calls if r["kind"] == "rank"], prices=_day_prices(tables["prices_raw"], day), stories=stories,
        results=[r for r in tables["results"].to_pylist() if r["filed_on"]], filings=_filings(tables), day=day, cap=DAILY_CAP, done=done)
    if not picks:
        return []
    try:
        ask = asker()
    except NoModelToken:
        return []
    today = {r["isin"]: r for r in forecasts if str(r["date"]) == day}
    actions: dict[str, list[dict]] = {}
    for a in tables["corporate_actions"].to_pylist():
        actions.setdefault(a["isin"], []).append(a)
    out = []
    for pick in picks:
        brief = _brief(pick, day, today[pick.isin], tables, [s for s in stories if s["isin"] == pick.isin], actions)
        try:
            got = view.read(brief, ask)
        except NoModelToken:
            break
        if got:
            out.append({"date": date.fromisoformat(day), "isin": pick.isin, "symbol": pick.symbol, "tier": pick.tier, "triggers": ", ".join(pick.triggers), **got})
    return out


def _said(raw: str) -> list[dict]:
    """A stored list of reasons or risks as the pane shows it: both languages, without the evidence the checks used."""
    return [{"text_en": r["text_en"], "text_bn": r["text_bn"]} for r in json.loads(raw)]


def _view(model) -> dict[str, dict]:
    """The `view` section of every stock the model has read: its newest read, dated, with the two-views mark (symbol -> body)."""
    out = {}
    for v in two_views.current(model).values():
        r = v["read"]
        out[r["symbol"]] = {"as_of": v["on"], "symbol": r["symbol"], "call": r["call"], "chance_pct": r["chance_pct"], "code_call": r["code_call"],
                            "code_chance_pct": r["code_chance_pct"], "summary_en": r["summary_en"], "summary_bn": r["summary_bn"],
                            "reasons": _said(r["reasons_json"]), "risks": _said(r["risks_json"]), "two_views": v["two_views"], "model": r["model"]}
    return out


SECTIONS = (Section("stock", "view", _view, stock=True),)


def also(rows, raw, tables):
    return Extra(notes={"model_read": f"{len(rows)} stocks read by the model ({', '.join(sorted({r['tier'] for r in rows})) or 'none'})"})
