"""surveillance: the exchange's two surveillance lists, ASM (additional) and GSM (graded), as they stand on the morning of the run (source X7,
read through the NSE JSON API adapter) -> model table `surveillance`, one row a day, stock (by ISIN) and list, with the stage the list gives (#455).
NSE serves only today's list, so the history starts at the first run. The rank reads the newest day's rows as a red flag (`rank.flags`).
The lists name a stock by symbol only: it is placed through the master list's symbol history (`READS`), and a symbol no stock answers to is counted
in the report's `unplaced`, never keyed by symbol. The answers are read for any object that names a `symbol`, so ASM's long-term and short-term blocks
and GSM's flat list read alike; a stock on both ASM terms is one row (the later block, the short term, names its stage). A run in which neither list
names a stock fails: the lists are never empty, so an empty answer means the shape changed.
A Job on the platform (ADR 0018): it declares SOURCES, transform, OUTPUT and READS."""
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Output, Source
from stockpilot.sources import nse_api
from stockpilot.sources.outcome import rows_or_fail

AFTER: tuple[str, ...] = ()  # the rank reads whatever list is newest; a failed fetch here must not stop it (it leaves yesterday's list)
READS = ("master",)

SOURCES = [Source("x7_asm", nse_api.asm_items, nse_api.HALT_POLICY), Source("x7_gsm", nse_api.gsm_items, nse_api.HALT_POLICY)]
LISTS = {"x7_asm": "asm", "x7_gsm": "gsm"}
COLUMNS = {"date": "date", "isin": "string", "symbol": "string", "list": "string", "stage": "string"}


class Placed(list):
    """The rows, with the count of listed symbols no stock answers to."""

    def __init__(self, rows, unplaced):
        super().__init__(rows)
        self.unplaced = unplaced


def transform(raw, tables):
    named: dict[tuple[str, str, str], dict] = {}
    for source, kind in LISTS.items():
        for f in raw.get(source, []):
            for symbol, stage in rows_or_fail("NSE surveillance list", nse_api.surveillance_rows(f.body)):
                named[(f.day, symbol, kind)] = {"date": f.day, "symbol": symbol, "list": kind, "stage": stage}
    if not named:
        return Placed([], 0)
    kept, dropped = with_isin(list(named.values()), alias_table(tables["master"]))
    return Placed(kept, len(dropped))


def also(rows, raw, tables):
    return Extra(notes={"unplaced": rows.unplaced})


def _names_stocks(rows, raw):
    named = any(r.body for src in LISTS for r in raw.get(src, []) if rows_or_fail("NSE surveillance list", nse_api.surveillance_rows(r.body)))
    return None if named else "surveillance: neither the ASM nor the GSM list names a stock, so the answer's shape has changed"


OUTPUT = Output(table="surveillance", key=("date", "isin", "list"), columns=COLUMNS, invariants=(_names_stocks,))
