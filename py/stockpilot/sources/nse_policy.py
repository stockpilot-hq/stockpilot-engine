"""How the NSE website's JSON API is called (headers a browser sends, one request every 1.1 s, an error page refused). The events, results,
shareholding, surveillance and corporate-actions Jobs all read that API, so the policy is theirs in common, outside every Job."""
from stockpilot.platform.job import Policy

BROWSER = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
           "Accept": "application/json, text/plain, */*", "Referer": "https://www.nseindia.in/"}
NSE_POLICY = Policy(min_interval=1.1, retries=3, backoff=2.0, breaker=5, headers=BROWSER,
                    reject=lambda r: "not JSON (a cookie or error page)" if r.body[:1] not in (b"[", b"{") else None)
