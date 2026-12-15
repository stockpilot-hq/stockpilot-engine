"""How the NSE website's JSON API is called (headers a browser sends, one request every 1.1 s, an error page refused). The events, results,
shareholding, surveillance and corporate-actions Jobs all read that API, so the policy is theirs in common, outside every Job."""
from stockpilot.platform.client import BROWSER_AGENT
from stockpilot.platform.job import Policy

HOST = "https://www.nseindia.in"
BROWSER = {"User-Agent": BROWSER_AGENT,
           "Accept": "application/json, text/plain, */*", "Referer": HOST + "/"}
NSE_POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                    reject=lambda r: "not JSON (a cookie or error page)" if r.body[:1] not in (b"[", b"{") else None)
