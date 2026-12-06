"""surveillance: the exchange's two surveillance lists, ASM (additional) and GSM (graded), as they stand on the morning of the run (source X7,
`/api/reportASM` and `/api/reportGSM`) -> model table `surveillance`, one row a day, stock (by ISIN) and list, with the stage the list gives (#455).
NSE serves only today's list, so the history starts at the first run. The rank reads the newest day's rows as a red flag (`rank.flags`).
The lists name a stock by symbol only: it is placed through the master list's symbol history (`READS`), and a symbol no stock answers to is counted
in the report's `unplaced`, never keyed by symbol. The answers are read for any object that names a `symbol`, so ASM's long-term and short-term blocks
and GSM's flat list read alike; a stock on both ASM terms is one row (the later block, the short term, names its stage). A run in which neither list
names a stock fails: the lists are never empty, so an empty answer means the shape changed.
A Job on the platform (ADR 0018): it declares SOURCES, transform, OUTPUT and READS."""
import json
from dataclasses import replace

from stockpilot.jobs.events.exchange import NSE_POLICY
from stockpilot.platform.aliases import alias_table, with_isin
from stockpilot.platform.job import Extra, Item, Output, Source

ASM_URL = "https://www.nseindia.in/api/reportASM"
GSM_URL = "https://www.nseindia.in/api/reportGSM"
POLICY = replace(NSE_POLICY, halt=(429,))
STAGE_FIELDS = ("asmSurvIndicator", "gsmStage", "survIndicator", "stage")  # what the lists call the stage, ASM then GSM
AFTER: tuple[str, ...] = ()  # the rank reads whatever list is newest; a failed fetch here must not stop it (it leaves yesterday's list)
READS = ("master",)

SOURCES = [Source("x7_asm", lambda w: [Item(ASM_URL, w.end)], POLICY), Source("x7_gsm", lambda w: [Item(GSM_URL, w.end)], POLICY)]
LISTS = {"x7_asm": "asm", "x7_gsm": "gsm"}
COLUMNS = {"date": "date", "isin": "string", "symbol": "string", "list": "string", "stage": "string"}


def stocks_on(body) -> list[tuple[str, str]]:
    """(symbol, stage) of every stock a list's answer names, in the order it names them; the stage is "" when the list gives none."""
    found: list[tuple[str, str]] = []

    def walk(node):
        if isinstance(node, dict):
            symbol = node.get("symbol")
            if isinstance(symbol, str) and symbol.strip():
                found.append((symbol.strip().upper(), next((str(node[f]).strip() for f in STAGE_FIELDS if node.get(f)), "")))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(body)
    return found


class Placed(list):
    """The rows, with the count of listed symbols no stock answers to."""

    def __init__(self, rows, unplaced):
        super().__init__(rows)
        self.unplaced = unplaced


def transform(raw, tables):
    named: dict[tuple[str, str, str], dict] = {}
    for source, kind in LISTS.items():
        for f in raw.get(source, []):
            for symbol, stage in stocks_on(json.loads(f.body)):
                named[(f.day, symbol, kind)] = {"date": f.day, "symbol": symbol, "list": kind, "stage": stage}
    if not named:
        return Placed([], 0)
    kept, dropped = with_isin(list(named.values()), alias_table(tables["master"]))
    return Placed(kept, len(dropped))


def also(rows, raw, tables):
    return Extra(notes={"unplaced": rows.unplaced})


def _names_stocks(rows, raw):
    named = any(r.body for src in LISTS for r in raw.get(src, []) if stocks_on(json.loads(r.body)))
    return None if named else "surveillance: neither the ASM nor the GSM list names a stock, so the answer's shape has changed"


OUTPUT = Output(table="surveillance", key=("date", "isin", "list"), columns=COLUMNS, invariants=(_names_stocks,))
