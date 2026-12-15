"""The AMFI adapter (ADR 0030, #657): the NAV file (`NAVAll.txt`), which the master Job reads for every mutual fund. It owns the address, the polite
policy, the HTML-instead-of-file check and the reading of the file: a `;`-separated list with section titles and fund-house names between the schemes,
a scheme with up to two ISINs (payout or growth, reinvestment), and the plan and option added to a name that does not say them.

The adapter class (`Amfi`) reads through the outbound call; `nav_items` and `nav_rows` serve a Job on the platform, whose runner fetches the file."""
from __future__ import annotations

import re

from stockpilot.platform.client import Client, Missing
from stockpilot.platform.client import Refused as RefusedCall
from stockpilot.platform.job import Item, Policy, Window
from stockpilot.sources.outcome import Absent, Changed, Refused, guarded, html_page

SOURCE = "amfi"
NAV_URL = "https://portal.amfiindia.com/spages/NAVAll.txt"
POLICY = Policy(min_interval=0.5, retries=3, backoff=2.0, breaker=5, reject=html_page, system="amfi")
FUND_ISIN = re.compile(r"INF[0-9A-Z]{9}")


def nav_items(window: Window) -> list[Item]:
    """The file is today's list: one ask, filed under the window's last day."""
    return [Item(NAV_URL, window.end)]


def nav_rows(body: bytes) -> list[dict] | Changed:
    """One row for each fund ISIN: `isin`, `amfi_code` and `name`. A scheme that carries an ISIN already given by an earlier scheme leaves it to that one."""
    def read():
        header, seen, out = None, set(), []
        for line in body.decode("utf-8-sig").splitlines():
            cells = [c.strip() for c in line.split(";")]
            if cells[0].startswith("Scheme Code"):
                header = cells
            elif header and len(cells) >= 6 and cells[0].isdigit():
                r = dict(zip(header, cells))
                name = r["Scheme Name"]
                for extra in (r.get("Plan"), r.get("Option")):
                    if extra and extra.lower() not in name.lower():
                        name += f" - {extra}"
                for col in header[1:3]:
                    isin = r[col]
                    if FUND_ISIN.fullmatch(isin) and isin not in seen:
                        seen.add(isin)
                        out.append({"isin": isin, "amfi_code": cells[0], "name": name})
        if header is None:
            return Changed("AMFI NAV file: no header line (`Scheme Code;...`)")
        return out
    return guarded("AMFI NAV file", read)


class Amfi:
    """Reads the AMFI NAV file through one outbound call. Answers fund rows, or `Absent` (a 404), `Refused(reason)` or `Changed(what)`."""

    def __init__(self, client: Client):
        self.client = client

    def funds(self) -> list[dict] | Absent | Refused | Changed:
        try:
            res = self.client.get(NAV_URL)
        except Missing as e:
            return Absent(str(e))
        except RefusedCall as e:
            return Refused(str(e))
        return nav_rows(res.body)
