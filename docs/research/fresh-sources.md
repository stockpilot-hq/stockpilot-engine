# Fresh sources (1 Dec 2026). V = verified today (fetched/curl'd), R = recalled/secondary.
See handback summary for the full text; key probes:
- Yahoo v8 chart AAPL + RELIANCE.NS 5m: 200 JSON, no cookie (V, curl from VM). v7/quote: 401 Unauthorized; v10/quoteSummary: 401 Invalid Crumb (V).
- Stooq CSV from VM: JS bot-check page, not CSV (V).
- NSE /api/quote-equity: 403 from VM without cookies (V). NSE UDiFF bhavcopy zip 20261130: 200, 3790 rows (V).
- api.kite.trade/instruments: 200 text/csv 10 MB, no auth (V).
- BSE announcements.xml / notices.xml RSS: 200 (V).
- GitHub schedule min 5 min, delays, drops, 60-day public-repo disable (V docs). CF free: 5 crons/account, 10 ms CPU (V docs).
