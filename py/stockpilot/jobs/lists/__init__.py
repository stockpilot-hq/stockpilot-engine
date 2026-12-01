"""The lists Job: Worth following's lists with the reasons for each stock (each row carries its updated time). Public data only: "you hold" needs the holdings and is built in the
browser from `money`; nothing private reaches this Job.

Lists: top10 and just_missed (the screen's ranks 1 to 10 and 11 to 20), has_view (the calls that say Buy or Watch),
falling (the weakest tenth on momentum). `busy_today` has no rows: the app holds no near-live quotes (v3.2, #297)."""
from datetime import datetime

from stockpilot.io.clock import ist_now, ist_text

from .templates import render

KIND = DATASET = "lists"
TOP_N = 10
MISSED_TO = 20
FALLING_MAX = 10
VIEW_MAX = 20           # every listed stock has a call; the list shows the strongest among the stocks the screen ranks
FALLING_AT = 0.10
VIEW_VERDICTS = ("Buy", "Watch")
TOP_FACTOR = 0.85       # a factor at or above this percentile is named as a reason


def _row(list_id: str, r: dict, position: int, reasons: list[dict], at: str) -> dict:
    return {"id": f"{list_id}:{r['symbol']}", "list": list_id, "symbol": r["symbol"], "exchange": r["exchange"],
            "position": position, "reasons_json": _dump(reasons), "updated_at": at}


def _dump(x) -> str:
    import json
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"))


def _factor_reasons(r: dict) -> list[dict]:
    out = []
    for key, f in (("quality_top", "quality"), ("value_top", "value"), ("momentum_top", "momentum"), ("risk_top", "risk")):
        if r.get(f) is not None and r[f] >= TOP_FACTOR:
            out.append(render(key))
    return out


def _one_per_symbol(rows: list[dict]) -> list[dict]:
    """A company listed on both exchanges has one symbol, and a list row's id is list:symbol: keep its first row only."""
    first: dict = {}
    for r in rows:
        first.setdefault(r["symbol"], r)
    return list(first.values())


def build(screen: list[dict], calls: list[dict], at: str) -> list[dict]:
    """screen: the screen file's rows; calls: [{symbol, exchange, verdict, chance}]."""
    passed = _one_per_symbol(sorted((r for r in screen if r.get("rank")), key=lambda r: r["rank"]))
    rows = []
    for i, r in enumerate(passed[:TOP_N], 1):
        rows.append(_row("top10", r, i, [render("rank", rank=str(i), passed=str(len(passed)))] + _factor_reasons(r), at))
    for i, r in enumerate(passed[TOP_N:MISSED_TO], 1):
        rows.append(_row("just_missed", r, i, [render("missed", rank=str(TOP_N + i))] + _factor_reasons(r), at))
    ranked = {r["symbol"] for r in passed}
    view = [c for c in calls if c["verdict"] in VIEW_VERDICTS and c.get("chance") is not None
            and c["symbol"] in ranked]
    view.sort(key=lambda c: (-c["chance"], c["symbol"]))
    for i, c in enumerate(_one_per_symbol(view)[:VIEW_MAX], 1):
        rows.append(_row("has_view", c, i, [render("has_view", verdict=c["verdict"], chance=str(round(c["chance"] * 100)))], at))
    falling = sorted((r for r in screen if r.get("momentum") is not None and r["momentum"] <= FALLING_AT and r.get("score") is not None),
                     key=lambda r: (r["momentum"], r["symbol"]))
    for i, r in enumerate(_one_per_symbol(falling)[:FALLING_MAX], 1):
        rows.append(_row("falling", r, i, [render("falling")], at))
    return rows


def run(ctx, screen: list[dict] | None = None, calls: list[dict] | None = None,
        now: datetime | None = None) -> str:
    at = ist_text(now or ist_now())
    if screen is None:
        inputs = ctx.client._ok("/api/lists/inputs", None, "GET")
        calls = inputs["calls"]
        if not inputs.get("screen"):
            raise RuntimeError("no screen file yet")
        screen = ctx.client._ok(inputs["screen"]["file"], None, "GET")["rows"]
    rows = build(screen, calls or [], at)
    ctx.publish(DATASET, rows, source="the screen and the calls", as_of=at)
    return f"{len(rows)} list rows"
