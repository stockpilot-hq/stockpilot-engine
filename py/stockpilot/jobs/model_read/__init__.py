"""model_read: the model reads every holding, watched stock and top 20 Idea each morning, and any other stock only when something happened to it
(spec #426, #447, #510, ADR 0028). Before `stock_list` in the morning group.

`triggers.choose` picks the stocks from what the morning run just built (the tracked stocks and top Ideas every day; for the rest a verdict
changed, a level crossed, a large tagged story, new results or a filing, about to enter Ideas), in reading order, under the run's cap (`RUN_CAP`). For each the model gets the mechanical numbers and the stock's news
(Analyse's brief, `view`) and writes its own view with English and Bengali text -> model table `model_views`, one row per stock and day, kept
as a record (ADR 0024): a stock with no trigger keeps its last read, shown with its date. The view is scored apart and never moves the rank,
the calls or Ideas. Each stock's newest read goes into its shard as the `view` section, dated, with the "two views" mark (#459, `two_views`).
A stock with no mechanical forecast today is not read. The holdings and watchlist come from the Worker's signed `/api/ingest/tracked`
(`tracked`); the public record marks them no differently from a top Idea (tier `daily`). A refused or failed answer keeps nothing; no model token (a local run, a pull request) asks
nothing. A Job on the platform (ADR 0018); the model runs through the Worker's gate, with the owners' token (the protected `models` environment)."""
import json
import os
from datetime import date

import pyarrow.compute as pc

from stockpilot.io import Door
from stockpilot.runtime.client import JobClient
from stockpilot.jobs.analyse.brief import FACT_KEYS, build
from stockpilot.jobs.news_tag import SEP
from stockpilot.jobs.stock_chart import ACTION_COLUMNS, ActionIndex, COLUMNS as PRICE_COLUMNS, actions_of, adjustment, one_per_day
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

RUN_CAP = 150  # stocks the model reads in one run, whatever else is due (Haiku; one gate row each). The daily reads come first, so the cap cuts triggered stocks first
STORIES_SHOWN = 8
COLUMNS = {"date": "date", "isin": "string", "symbol": "string", "tier": "string", "triggers": "string", "call": "string", "chance_pct": "int64",
           "code_call": "string", "code_chance_pct": "int64", "summary_en": "string", "summary_bn": "string", "reasons_json": "string",
           "risks_json": "string", "model": "string"}
OUTPUT = Output(table="model_views", key=("date", "isin"), columns=COLUMNS, by_date=True)  # a record: a day's file only gains rows (ADR 0024)


def asker():
    """`ask(text) -> text`: the model through the Worker's gate. A run with no Worker to ask asks nothing."""
    return model_client.gated_asker(view.KIND)


TRACKED_PATH = "/api/ingest/tracked"


def tracked(master: list[dict], door: Door | None = None) -> set[str] | None:
    """ISINs of every holding and watched stock, from the Worker's signed read (symbols are placed through the master list). None where
    there is no Worker to ask (a dry run, a local run): the owners' lists are then unknown, and only the top Ideas and the triggers pick."""
    if door is None and not (os.environ.get("STOCKPILOT_API_URL") and os.environ.get("STOCKPILOT_INGEST_KEY")):
        return None
    status, body = JobClient(door or Door.from_env()).post(TRACKED_PATH, method="GET")
    if status >= 300:
        raise RuntimeError(f"the tracked-stocks read answered {status}")
    by_symbol = {m["nse_symbol"]: m["isin"] for m in master if m.get("nse_symbol") and not m.get("delisted_on")}
    return set(body.get("isins", [])) | {by_symbol[s] for s in body.get("symbols", []) if s in by_symbol}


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


def _brief(pick: triggers.Pick, day: str, forecast: dict, tables, stories: list[dict], actions: ActionIndex) -> dict:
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


_selection = {"picks": 0, "known": False}  # what the last `transform` chose, for the summary line (`also`)


def _select(tables) -> tuple[str, list[dict], list[dict], list[triggers.Pick], bool]:
    """(day, forecasts, stories, the stocks to read in reading order, whether the owners' lists were known). Nothing is asked here."""
    calls = tables["calls"].to_pylist()
    forecasts = [r for r in calls if r["kind"] == "forecast"]
    if not forecasts:
        return "", [], [], [], False
    day = max(str(r["date"]) for r in forecasts)
    done = {r["isin"] for r in tables["model_views"].to_pylist() if str(r["date"]) == day}
    stories = _tagged(tables)
    owned = tracked(tables["master"])
    picks = triggers.choose(
        forecasts=forecasts, ranks=[r for r in calls if r["kind"] == "rank"], prices=_day_prices(tables["prices_raw"], day), stories=stories,
        results=[r for r in tables["results"].to_pylist() if r["filed_on"]], filings=_filings(tables), day=day, cap=RUN_CAP, done=done,
        tracked=owned or set())
    return day, forecasts, stories, picks, owned is not None


def transform(raw, tables):
    day, forecasts, stories, picks, known = _select(tables)
    _selection.update(picks=len(picks), known=known)
    if not picks:
        return []
    try:
        ask = asker()
    except NoModelToken:
        return []
    today = {r["isin"]: r for r in forecasts if str(r["date"]) == day}
    actions = ActionIndex.of(tables["corporate_actions"].to_pylist())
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
    """The summary line: stocks read, or, where no read was made (no model token: a dry run, a pull request), how many a real run would read."""
    would, lists = _selection["picks"], "" if _selection["known"] else "; holdings and watchlist not read here"
    if not rows and would:
        return Extra(notes={"model_read": f"would read {would} stocks (no model token{lists})"})
    return Extra(notes={"model_read": f"{len(rows)} stocks read by the model of {would} due ({', '.join(sorted({r['tier'] for r in rows})) or 'none'}){lists}"})
