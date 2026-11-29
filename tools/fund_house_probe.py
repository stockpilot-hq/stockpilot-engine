"""Read-only probe: for each page in config/fund_house_sources.json, say what Actions can read there.
Prints status, size, the sheet links the Job would pick (fund_holdings.latest_files), every link that names a portfolio,
and API/JSON addresses a script-built page loads. Writes nothing and uses no secret. Run from the repo root:
  uv run --frozen --project py python tools/fund_house_probe.py"""
import json
import re
import urllib.error
import urllib.request
from pathlib import Path

from stockpilot.sources import fund_holdings as fh
from stockpilot.sources.http import HEADERS

SOURCES = Path(__file__).resolve().parents[1] / "config" / "fund_house_sources.json"
API_HINT = re.compile(r"""["'(]((?:https?:)?//[^"'\s)]+|/[A-Za-z0-9_\-./]*(?:api|Api|portfolio|Portfolio|download|Download)[^"'\s)]*)["')]""")


def get(url: str):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=HEADERS), timeout=60) as r:
            return r.status, r.headers.get("content-type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, "", b""
    except Exception as e:  # noqa: BLE001
        return repr(e)[:150], "", b""


def end_to_end(house: str, entry) -> None:
    """The Job's own path for one house: resolve files, read them, match to AMFI funds. Prints counts and unmatched titles."""
    from stockpilot.sources import fund_universe as fu
    from stockpilot.sources.http import fetch
    funds = fu.group_funds(fu.parse_navall(fetch(fu.NAVALL_URL)))
    urls, notes = fh.resolve_urls(fetch, entry)
    got = fh.load_house(fetch, urls, funds, amc=house)
    print(f"  END-TO-END {house}: urls={urls} notes={notes}\n    matched={len(got['matched'])} unmatched={len(got['unmatched'])} failed={len(got['failed'])}")
    print("    unmatched sample:", [t[:70] for t in got["unmatched"][:12]])
    for m in got["matched"][:3]:
        print(f"    matched: {m['name'][:60]!r} as_of={m['as_of']} rows={len(m['rows'])} pct_sum={round(sum(r['pct_nav'] or 0 for r in m['rows']), 1)}")


def main() -> None:
    for house, entry in json.loads(SOURCES.read_text()).items():
        pages, files = fh.house_sources(entry)
        print(f"== {house}: status={entry.get('status')} pages={len(pages)} files={len(files)}")
        for page in pages + files:
            status, ctype, body = get(page)
            print(f"  {page}\n    -> {status} {ctype} {len(body)} bytes")
            if not body or page in files:
                continue
            html = body.decode("utf-8", errors="replace")
            links = fh.find_links(html, page)
            picked = fh.latest_files(links)[:10]
            print("    picked:", picked)
            for f in picked[:1]:                                   # read the first file the way the Job would
                st, ct, fb = get(f)
                got = fh.parse_workbook(fb, f) if fb else []
                print(f"    first file -> {st} {ct} {len(fb)} bytes magic={fb[:4]!r} sheets_with_isin={len(got)}")
                if fb[:2] == b"PK":
                    from stockpilot.trades.xlsx import Workbook
                    wb = Workbook(fb)
                    names = list(wb.sheets)
                    print(f"      sheet names ({len(names)}): {names[:8]} ... {names[-4:]}")
                    for nm in names[:2] + names[-1:]:
                        print(f"      top rows of {nm!r}: {[wb.rows(nm)[i] for i in range(min(9, len(wb.rows(nm))))]}")
                for g in got[:3]:
                    print(f"      title={g['title']!r} amc={g['amc']!r} as_of={g['as_of']} rows={len(g['rows'])} first={g['rows'][:1]}")
            for u, t in [(u, t) for u, t in links if "portfolio" in f"{u} {t}".lower()][:15]:
                print(f"    link: {t[:60]!r} {u}")
            for hint in sorted(set(API_HINT.findall(html)))[:15]:
                print(f"    hint: {hint}")
            if picked and house.startswith("Nippon"):
                end_to_end(house, entry)


if __name__ == "__main__":
    main()
