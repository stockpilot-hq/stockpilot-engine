"""Static flow map: sources -> raw files -> model tables -> methods -> screen sections."""
SCREENS = {
 "screen_today": "Today", "screen_watchlist": "Watchlist", "screen_market": "Market", "screen_holdings": "Holdings", "screen_funds": "Funds"}
SECTIONS = {  # section id -> (screen, label)
 "sec_today_calls": ("screen_today", "Calls: what to do today"),
 "sec_today_events": ("screen_today", "Events and news that matter"),
 "sec_watch_list": ("screen_watchlist", "Watch list with call and range"),
 "sec_watch_stock": ("screen_watchlist", "Stock page: chart, results, holders"),
 "sec_market_index": ("screen_market", "Indices and breadth"),
 "sec_market_flows": ("screen_market", "FII/DII flows and movers"),
 "sec_hold_positions": ("screen_holdings", "Positions and P&L (owner broker data, not in trial)"),
 "sec_hold_flags": ("screen_holdings", "Red flags on holdings"),
 "sec_fund_rank": ("screen_funds", "Fund ranking by category"),
 "sec_fund_detail": ("screen_funds", "Fund page: NAV, cost, risk"),
}
# source id -> (label, family)
SOURCES = {
 "N1": ("NSE sec_bhavdata_full (prices + delivery)", "prices"), "N2": ("NSE UDiFF bhavcopy (ISIN)", "prices"), "N3": ("NSE PR zip (mcap, corporate actions, board meetings)", "prices"),
 "N4": ("NSE ind_close_all (170 indices, P/E P/B)", "prices"), "N5": ("NSE 52-week high/low", "prices"), "N6": ("NSE CM volatility", "prices"), "N16": ("NSE MTO delivery", "prices"),
 "B1": ("BSE UDiFF bhavcopy", "prices"), "N8": ("NSE EQUITY_L (ISIN master)", "reference"), "N9": ("NSE index membership lists", "reference"),
 "N10": ("NSE bulk and block deals", "ownership"), "N19": ("NSE participant OI", "market"), "N13": ("NSE F&O bhavcopy", "derivatives"),
 "X1": ("NSE results index (JSON)", "fundamentals"), "N12": ("NSE results XBRL files", "fundamentals"), "X2": ("NSE shareholding pattern (JSON)", "ownership"),
 "X3": ("NSE promoter pledge (JSON)", "ownership"), "X4": ("NSE corporate actions (JSON)", "actions"), "X9": ("NSE announcements (JSON)", "events"),
 "X10": ("NSE credit ratings (JSON)", "events"), "X14": ("NSE SAST reg 29 (JSON)", "ownership"), "X16": ("NSE insider trades (JSON)", "ownership"),
 "X7": ("NSE ASM/GSM surveillance (JSON)", "risk"), "X8": ("NSE FII/DII cash (JSON)", "market"), "F1": ("AMFI NAVAll", "funds"), "F2": ("AMFI NAV history (all schemes)", "funds"),
 "F3": ("AMFI scheme master", "funds"), "F4": ("AMFI TER", "funds"), "F5": ("AMFI average AUM", "funds"), "F6": ("mfapi.in NAV per scheme", "funds"),
 "W1": ("Publisher news RSS", "news"), "W2": ("Google News RSS", "news"), "B2": ("BSE announcements RSS", "events"), "O1": ("Frankfurter USD/INR", "market"), "O2": ("Yahoo chart (cross-check)", "prices"),
}
TABLES = {
 "t_security_master": "security_master (ISIN key + aliases)", "t_prices": "prices_raw (daily, unadjusted)", "t_actions": "corporate_actions", "t_fund": "fund_master + fund_nav (per plan)",
 "t_fund": "fund_master + fund_nav (per plan)", "t_fundamentals": "fundamentals (XBRL + announcement time)", "t_shareholding": "shareholding + pledge (filing date)", "t_events": "events (announcements, deals, ratings)", "t_index": "index_levels",
}
METHODS = {"m_momentum": "Momentum 12-1", "m_value": "Earnings-yield value", "m_flags": "Red flags (code rules)", "m_fundrank": "Fund rank (return, risk, cost)", "m_adjust": "Price adjustment from actions"}
# edges
E = []
def e(a, b, why=""): E.append({"from": a, "to": b, "why": why})
for s in ("N8", "N9", "B1", "N2", "F3", "F1"): e(f"src_{s}", "t_security_master", "ISIN key and aliases")
for s in ("N1", "N16", "N5", "N6", "N3"): e(f"src_{s}", "t_prices", "daily prices, delivery, volatility")
e("src_B1", "t_prices", "BSE close for cross-check"); e("src_N4", "t_index", "index levels, P/E, P/B")
e("src_X4", "t_actions", "splits, bonus, dividends"); e("src_N3", "t_actions", "forward actions (bc)")
e("src_X1", "t_fundamentals", "filing index and timestamps"); e("src_N12", "t_fundamentals", "numbers from XBRL")
e("src_X2", "t_shareholding", "promoter and public %"); e("src_X3", "t_shareholding", "pledge %")
for s in ("X9", "X10", "X14", "X16", "N10", "B2", "W1", "W2"): e(f"src_{s}", "t_events", "dated events and news")
e("src_X7", "m_flags", "surveillance list"); e("src_X8", "t_index", "flows")
for s in ("F2", "F6"): e(f"src_{s}", "t_fund", "NAV history per plan")
for s in ("F4", "F5"): e(f"src_{s}", "t_fund", "cost and AUM")
e("t_prices", "m_adjust"); e("t_actions", "m_adjust"); e("m_adjust", "m_momentum", "adjusted close")
e("t_prices", "m_value", "price"); e("t_fundamentals", "m_value", "TTM EPS"); e("t_shareholding", "m_flags", "pledge"); e("t_fundamentals", "m_flags", "loss streak")
e("t_fund", "m_fundrank")
e("m_momentum", "sec_today_calls"); e("m_value", "sec_today_calls"); e("m_flags", "sec_today_calls"); e("m_flags", "sec_hold_flags"); e("m_flags", "sec_watch_list")
e("m_momentum", "sec_watch_list"); e("m_value", "sec_watch_list"); e("t_events", "sec_today_events"); e("t_fundamentals", "sec_watch_stock"); e("t_shareholding", "sec_watch_stock")
e("t_prices", "sec_watch_stock"); e("t_index", "sec_market_index"); e("t_events", "sec_market_flows"); e("t_prices", "sec_market_flows")
e("m_fundrank", "sec_fund_rank"); e("t_fund", "sec_fund_detail"); e("t_security_master", "sec_hold_positions", "ISIN join to owner holdings")
e("t_prices", "sec_hold_positions")
def build(stats=None):
    stats = stats or {}
    nodes = []
    for k, (label, fam) in SOURCES.items():
        nodes.append({"id": f"src_{k}", "kind": "source", "label": label, "family": fam, **stats.get(k, {})})
        nodes.append({"id": f"raw_{k}", "kind": "raw", "label": f"{k} raw files (gzip)", "family": fam})
        E.append({"from": f"src_{k}", "to": f"raw_{k}", "why": "download"})
    for k, l in TABLES.items(): nodes.append({"id": k, "kind": "table", "label": l, **stats.get(k, {})})
    for k, l in METHODS.items(): nodes.append({"id": k, "kind": "method", "label": l, **stats.get(k, {})})
    for k, (sc, l) in SECTIONS.items(): nodes.append({"id": k, "kind": "section", "label": l, "screen": sc})
    for k, l in SCREENS.items(): nodes.append({"id": k, "kind": "screen", "label": l})
    for k, (sc, l) in SECTIONS.items(): E.append({"from": k, "to": sc, "why": "section of screen"})
    edges = []
    seen = set()
    for x in E:
        # model tables read from raw files where a raw node exists
        if x["from"].startswith("src_") and x["to"].startswith(("t_", "m_")):
            src = x["from"][4:]
            x = {**x, "from": f"raw_{src}"}
        key = (x["from"], x["to"])
        if key in seen: continue
        seen.add(key); edges.append(x)
    return {"nodes": nodes, "edges": edges, "legend": {"source": "where it comes from", "raw": "saved compressed file", "table": "model table (parquet)", "method": "computed score", "section": "part of a screen", "screen": "screen"}}
