"""stock_list: the one public list of stocks the Today and Watchlist screens share (spec #394). Every stock the newest price day priced,
with its last two closes, delivery share, sector, a month of closes, momentum rank and latest call, and (#459) the model's latest dated read with the "two views" mark. It holds no owner data: the browser
picks the held and watched stocks out of it by ISIN. Built from `prices_raw`, `master` and the `calls` history (what `stock_call` and
`rank` appended the same run), so it adds no model work of its own. A Job on the platform (ADR 0018)."""
from stockpilot.jobs.model_read import two_views
from stockpilot.platform.stock_panel import head_of, stocks_by_symbol
from stockpilot.platform.price_reader import one_per_day
from stockpilot.platform.job import Output, Section

AFTER = ("prices_nse", "master", "stock_call", "rank", "model_read")
SOURCES: list = []
OUTPUT = Output(table="stock_list", key=(), columns={"date": "date"})

SPARK_DAYS = 30  # the closes behind a row's small chart


def transform(raw):
    return []


def _calls_on(model, day: str) -> tuple[dict[str, dict], dict[str, int]]:
    """The day's forecasts and momentum ranks from the calls history, by ISIN."""
    rows = [r for r in model.rows("calls", ["date", "isin", "kind", "verdict", "chance", "sell_at_once_at", "up_at", "down_at", "rank"], since=day) if r["date"].isoformat() == day]
    return ({r["isin"]: r for r in rows if r["kind"] == "forecast"}, {r["isin"]: r["rank"] for r in rows if r["kind"] == "rank"})


CHANGE_LOOKBACK_DAYS = 14  # how far back the call before today's is looked for
CHANCE_MOVE = 0.05  # the same rule as the contract's callChange: the word changed, or the chance moved this far


def _changes(model, day: str, today: dict[str, dict]) -> dict[str, dict]:
    """By ISIN, what moved between today's forecast and the one before it (R29): the earlier day, its word and its chance."""
    from datetime import date, timedelta

    since = (date.fromisoformat(day) - timedelta(days=CHANGE_LOOKBACK_DAYS)).isoformat()
    earlier: dict[str, dict] = {}
    for r in sorted(model.rows("calls", ["date", "isin", "kind", "horizon_days", "verdict", "chance"], since=since), key=lambda r: (r["date"], -r["horizon_days"])):
        if r["kind"] == "forecast" and r["date"].isoformat() < day:
            earlier[r["isin"]] = r  # the newest earlier day wins; within a day the shortest horizon, as the call shown is
    out = {}
    for isin, cur in today.items():
        prev = earlier.get(isin)
        if not prev:
            continue
        moved = prev["chance"] is not None and cur["chance"] is not None and abs(cur["chance"] - prev["chance"]) >= CHANCE_MOVE - 1e-9
        if prev["verdict"] != cur["verdict"] or moved:
            out[isin] = {"since": prev["date"].isoformat(), "from_verdict": prev["verdict"], "from_chance": prev["chance"]}
    return out


def _model_view(v: dict | None) -> dict | None:
    return {k: v[k] for k in ("on", "call", "chance_pct", "two_views")} if v else None


def build(_rows, model) -> dict:
    master = {r["isin"]: r for r in model.rows("master", ["isin", "name", "industry"])}
    names = {i: r["name"] for i, r in master.items()}
    heads = [(head_of(rows, names, symbol), rows) for symbol, rows in stocks_by_symbol(model)]
    if not heads:
        return {"as_of": None, "stocks": []}
    as_of = max(h["as_of"] for h, _ in heads)
    forecast, ranked = _calls_on(model, as_of)
    changed = _changes(model, as_of, forecast)
    views = two_views.current(model)
    out = []
    for h, rows in heads:
        isin, call = h["isin"], forecast.get(h["isin"])
        out.append({"symbol": h["symbol"], "isin": isin, "name": h["name"], "sector": (master.get(isin) or {}).get("industry") or None,
                    "price": h["close"], "prev_close": h["prev_close"], "price_on": h["as_of"], "delivery_pct": h["delivery_pct"],
                    "spark": [round(d["close"], 2) for d in one_per_day(rows)[-SPARK_DAYS:]], "rank": ranked.get(isin),
                    "verdict": call["verdict"] if call else None, "chance": call["chance"] if call else None,
                    "stop_at": call["sell_at_once_at"] if call else None, "up_at": call["up_at"] if call else None, "down_at": call["down_at"] if call else None, "call_on": as_of if call else None, "change": changed.get(isin), "model_view": _model_view(views.get(isin))})
    return {"as_of": as_of, "stocks": sorted(out, key=lambda r: r["symbol"])}


SECTIONS = (Section("today", "stocks", build), Section("watchlist", "stocks", build))
