"""movers: the day's top 10 gainers and top 10 losers among stocks that traded at least 1 crore rupees (`LIQUIDITY_FLOOR`),
the `movers` section of the `market` payload. Built from the model table `prices_raw` (names from the master list when it
is built); no source of its own and no table of its own: the section is rebuilt from the newest priced day on every run.
A Job on the platform (ADR 0018)."""
from stockpilot.platform.job import Output, Section
from stockpilot.platform.price_reader import PriceReader, quotes_of

AFTER = ("prices_nse", "master")
SOURCES: list = []

LIQUIDITY_FLOOR = 10_000_000.0  # rupees traded on the day: 1 crore
SHOWN = 10

OUTPUT = Output(table="movers", key=(), columns={"date": "date"})


def transform(raw):
    return []


def build_section(prices: list[dict], names: dict[str, str]) -> dict:
    """`prices` are `prices_raw` rows (NSE, SME and BSE-only stocks alike); `names` maps ISIN to the master list's name."""
    day = max((str(r["date"]) for r in prices), default=None)
    quotes = [q for q in quotes_of(prices).values() if str(q["date"]) == day]
    moves = [{"symbol": r["symbol"], "name": names.get(r["isin"]), "close": r["close"],
              "change_pct": round((r["close"] - r["prev_close"]) / r["prev_close"] * 100, 2), "turnover_cr": round(r["turnover"] / 1e7, 2)}
             for r in quotes
             if r["turnover"] >= LIQUIDITY_FLOOR and r["prev_close"]]
    up = sorted((m for m in moves if m["change_pct"] > 0), key=lambda m: (-m["change_pct"], m["symbol"]))[:SHOWN]
    down = sorted((m for m in moves if m["change_pct"] < 0), key=lambda m: (m["change_pct"], m["symbol"]))[:SHOWN]
    return {"as_of": day, "floor_cr": int(LIQUIDITY_FLOOR // 1e7), "gainers": up, "losers": down,
            "unnamed": sum(m["name"] is None for m in up + down)}


def _section(_rows, model):
    prices = list(PriceReader(model).latest().values())
    names = {r["isin"]: r["name"] for r in model.rows("master", ["isin", "name"])}
    return build_section(prices, names)


SECTIONS = (Section("market", "movers", _section),)
