"""Seeds the recorded run's model store with what production holds that the recordings do not.
Usage: python tools/e2e/prefill.py <releases folder> <jobs.json> <"priced funds" | "corporate actions">
- priced funds: exchange-traded funds that are priced (series EQ, an ISIN of their own) but are not on the master list's equity file. Calls,
  ranks and charts must cope with them. They are `etfs` in jobs.json.
- corporate actions: the weekly Job's `corporate_actions` table, which has no recording. They are `actions` in jobs.json (symbol, ex_date,
  kind, subject, share_factor); each goes on the ISIN the recorded prices already hold for its symbol, so this runs after the backfill."""
import json
import sys
from datetime import date

from stockpilot.jobs import corporate_actions, prices_nse
from stockpilot.platform.publish import ModelReader, publish_table
from stockpilot.platform.releases import DirReleases


def funds(folder: str, spec: dict) -> None:
    rows = []
    for etf in spec.get("etfs", []):
        for day in etf["days"]:
            price = etf["close"]
            rows.append({"isin": etf["isin"], "symbol": etf["symbol"], "series": "EQ", "date": date.fromisoformat(day), "open": price, "high": price,
                         "low": price, "close": price, "prev_close": price, "volume": 1000, "turnover": price * 1000, "trades": 10,
                         "delivery_qty": None, "delivery_pct": None})
    if rows:
        publish_table(DirReleases(folder), prices_nse.OUTPUT, rows)
    print(f"prefilled {len(rows)} price rows of {len(spec.get('etfs', []))} funds")


def actions(folder: str, spec: dict) -> None:
    priced = ModelReader(DirReleases(folder)).rows("prices_raw", ["isin", "symbol", "date"])
    isin = {r["symbol"]: r["isin"] for r in sorted(priced, key=lambda r: r["date"]) if r["isin"]}
    rows = [{"symbol": a["symbol"], "isin": isin[a["symbol"]], "ex_date": date.fromisoformat(a["ex_date"]), "record_date": None, "kind": a["kind"],
             "subject": a["subject"], "amount": None, "share_factor": a["share_factor"], "face_value": None, "source": "nse"} for a in spec.get("actions", [])]
    if rows:
        publish_table(DirReleases(folder), corporate_actions.OUTPUT, rows, known_from=date.today().isoformat())
    print(f"prefilled {len(rows)} corporate actions")


def main(folder: str, spec_file: str, mode: str) -> None:
    spec = json.load(open(spec_file))
    {"priced funds": funds, "corporate actions": actions}[mode](folder, spec)


if __name__ == "__main__":
    main(*sys.argv[1:4])
