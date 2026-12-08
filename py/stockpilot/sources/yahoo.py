"""Yahoo Finance's unofficial JSON API as one source adapter behind the source port (#436, #449): the cookie and crumb sign-in, the polite
policy the spike decided (docs/research/yahoo-from-github-runners.md: one call a second, stop at the first 429) and the host. The
fundamentals Job (weekly, `v10/quoteSummary`) and the quotes Job (every 15 minutes in market hours, `v7/quote`) both ride on it."""
from stockpilot.platform.job import Policy, Session

HOST = "https://query2.finance.yahoo.com"
COOKIE_HOST = "https://fc.yahoo.com"  # answers 404 and still sets the cookie (the spike's finding); the finance page can redirect to a consent page instead
COOKIE_PAGE = "https://finance.yahoo.com/quote/{symbol}"
CRUMB = "https://query1.finance.yahoo.com/v1/test/getcrumb"
BROWSER = {"user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"}

POLICY = Policy(min_interval=1.0, retries=3, backoff=5.0, breaker=5, halt=(429,), headers=BROWSER,
                reject=lambda r: "HTML page instead of an answer" if r.body[:5].lower() in (b"<!doc", b"<html") else None)


def signin(get) -> Session:
    """The cookie from a finance page, then the crumb that goes with it."""
    cookie, seen = "", []
    for url in (COOKIE_HOST, COOKIE_PAGE.format(symbol="RELIANCE.NS")):
        page = get(url)
        cookie = "; ".join(c.split(";")[0].strip() for c in page.headers.get("set-cookie", "").split("\n") if "=" in c)
        if cookie:
            break
        seen.append(f"HTTP {page.status}")
    if not cookie:
        raise RuntimeError(f"no cookie ({', '.join(seen)})")
    crumb = get(CRUMB, {"cookie": cookie})
    if crumb.status != 200 or not crumb.body.strip():
        raise RuntimeError(f"no crumb (HTTP {crumb.status})")
    return Session(headers={"cookie": cookie}, params={"crumb": crumb.body.decode().strip()})
