"""corporate_actions: every dividend, bonus, split, buy-back, rights issue and demerger NSE lists for the whole market -> model table
`corporate_actions` (#438, ADR 0024). Prices stay unadjusted; this table adjusts them on read (#454).

Whole-market, not per stock: one call of NSE's `corporates-corporateActions` answers every stock for a window of ex-dates (about 80 KB for two
months), so the 1996 backfill is 31 calls (a year each) and a normal day is one, against about 2,600 one-second calls a stock at a time. A normal
day's window also looks 90 days ahead, so an ex-date is known the day NSE lists it. Paced like the other NSE JSON calls (1.1 s), the first 429
stops the sweep and keeps what arrived.

Append-only with `known_from` (ADR 0012): a row is one action (stock, ex-date, the exchange's subject); a revised record date appends a new row.
NSE's answer carries no announcement time, so `known_from` is the day we first saw the action; backfilled history is known from the backfill day.
The cash per share of a dividend is read from the subject text: the recorded answer has no per-share field of its own (face value is the only
structured number), so the subject is the only place it lives. `share_factor` is how many shares one becomes (bonus 1:1 gives 2, split Rs 10 to Rs 2 gives 5)."""
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Output, Source
from stockpilot.sources import nse_api
from stockpilot.sources.outcome import rows_or_fail

SOURCE = "nse"
POLICY = nse_api.HALT_POLICY
SOURCES = [Source("x4", urls=nse_api.action_items, policy=POLICY, first_day=nse_api.ACTIONS_FIRST_DAY)]
READS = ("master",)  # a row the exchange left without an ISIN is placed by its symbol

COLUMNS = {"symbol": "string", "isin": "string", "ex_date": "date", "record_date": "date", "kind": "string", "subject": "string",
           "amount": "float64", "share_factor": "float64", "face_value": "float64", "source": "string", "known_from": "date"}
OUTPUT = Output(table="corporate_actions", key=("isin", "ex_date", "subject"), columns=COLUMNS, revisable=True)


class PlacedActions(list):
    """The actions that have an ISIN, with the count no ISIN could be found for riding along to `also`."""

    def __init__(self, kept: list[dict], unplaced: int):
        super().__init__(kept)
        self.unplaced = unplaced
        self.unread = sum(1 for r in kept if (r["kind"] == "dividend" and r["amount"] is None) or (r["kind"] in ("split", "bonus") and r["share_factor"] is None))


def transform(raw, tables):
    seen: dict[tuple, dict] = {}
    for f in raw.get("x4", []):
        for r in rows_or_fail("NSE corporate actions", nse_api.action_rows(f.body)):
            seen.setdefault((r["symbol"], r["ex_date"], r["subject"]), {**r, "date": r["ex_date"], "source": SOURCE})
    rows = list(seen.values())
    kept, dropped = with_isin(rows, alias_table(tables["master"], [r for r in rows if r["isin"]]))
    return PlacedActions([{k: v for k, v in r.items() if k != "date"} for r in kept], len(dropped))


def also(rows, raw, tables):
    return Extra(notes={"unplaced": rows.unplaced, "unread": rows.unread})
