"""movers: the day's top 10 gainers and top 10 losers among stocks that traded at least 1 crore rupees (`LIQUIDITY_FLOOR`),
the `movers` section of the `market` payload. Built from the model table `prices_raw` (names from the master list when it
is built); no source of its own and no table of its own: the section is rebuilt from the newest priced day on every run.
A Job on the platform (ADR 0018)."""
from stockpilot.platform.job import Output, Payload

AFTER = ("prices_nse", "master")
SOURCES: list = []
STOCK_SERIES = ("EQ", "BE")  # rolling and trade-for-trade segments; SME, bonds and gold bonds are other things
LIQUIDITY_FLOOR = 10_000_000.0  # rupees traded on the day: 1 crore
SHOWN = 10

OUTPUT = Output(table="movers", key=(), columns={"date": "date"})


def transform(raw):
    return []


def build_section(prices: list[dict], names: dict[str, str]) -> dict:
    """`prices` are `prices_raw` rows; `names` maps ISIN to the master list's name."""
    day = max((str(r["date"]) for r in prices), default=None)
    moves = [{"symbol": r["symbol"], "name": names.get(r["isin"]), "close": r["close"],
              "change_pct": round((r["close"] - r["prev_close"]) / r["prev_close"] * 100, 2), "turnover_cr": round(r["turnover"] / 1e7, 2)}
             for r in prices
             if str(r["date"]) == day and r["series"] in STOCK_SERIES and r["turnover"] >= LIQUIDITY_FLOOR and r.get("prev_close")]
    up = sorted((m for m in moves if m["change_pct"] > 0), key=lambda m: (-m["change_pct"], m["symbol"]))[:SHOWN]
    down = sorted((m for m in moves if m["change_pct"] < 0), key=lambda m: (m["change_pct"], m["symbol"]))[:SHOWN]
    return {"as_of": day, "floor_cr": int(LIQUIDITY_FLOOR // 1e7), "gainers": up, "losers": down,
            "unnamed": sum(m["name"] is None for m in up + down)}


def _section(_rows, model):
    days = model.days("prices_raw")
    if not days:
        return build_section([], {})
    prices = model.rows("prices_raw", ["date", "isin", "symbol", "series", "close", "prev_close", "turnover"], days[-1])
    names = {r["isin"]: r["name"] for r in model.rows("master", ["isin", "name"])}
    return build_section(prices, names)


PAYLOADS = (Payload("market", "movers", _section),)
