"""Seeds the recorded run's model store with what production holds that the recordings do not: exchange-traded funds that are priced
(series EQ, an ISIN of their own) but are not on the master list's equity file. Calls, ranks and charts must cope with them.
Usage: python tools/e2e/prefill.py <releases folder> <jobs.json>   (the funds and their days are `etfs` in jobs.json)"""
import json
import sys
from datetime import date

from stockpilot.jobs import prices_nse
from stockpilot.platform.publish import publish_table
from stockpilot.platform.releases import DirReleases


def main(folder: str, spec_file: str) -> None:
    spec = json.load(open(spec_file))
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


if __name__ == "__main__":
    main(*sys.argv[1:3])
