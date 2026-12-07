# Design rules: final.html (M-a market card, L1 stock cards, N2 numbers grid)

Approved by the owner on 8 Dec. Build the real web app to match `final.html`. Colours are token names from `web/src/theme/tokens.css`.

## Layout
1. Desktop first. Top bar (brand, theme toggle), market card under it, then a two-column workbench: list left, stock pane right.
2. Width 1200px and up: columns `minmax(0,32fr) minmax(0,68fr)`. Below 1200px: the same columns at the width available. At 760px and below: one column; the list shows alone and a tap on an item opens the pane full-width with a "Back to list" button.
3. List and pane scroll on their own. Their height is the viewport minus top bar and market card. No fixed heights anywhere else.
4. Safety on every page: `overflow-x: clip`, `min-width: 0` on grid and flex children, `minmax(0,1fr)` tracks.
5. Dark and light both; follow the system, with a manual toggle.

## Market card (collapsible)
6. Radius 26px, `--surf` fill, hairline `--line`, `--shadow`, padding 0. The whole head row is the button (Enter and Space work, `aria-expanded`), with a 40px round chevron on the right.
7. Collapsed = exactly two lines and no blank space. Line 1: Nifty 50, Nifty Bank, Nifty IT, Smallcap 100 (name 11px muted, level 13px/700 with change % in `--gain`/`--loss`, 44x22 trend line) and India VIX with a calm (below 16) or nervous chip. Line 2 (12px, hairline above): up/down count with a green/red bar, FII net, DII net, best sector, worst sector, 52-week highs/lows.
8. Narrower screens drop items, never wrap: under 1180px hide 52-week; 1040px hide best/worst and VIX; 820px hide DII and the third index; 560px keep one index and the bar.
9. Expanded: a body under a hairline (`--c1`, max height 560px or 62vh, scrolls inside) with the full market detail: index cards, flows, breadth, sectors, top gainers and losers. Starts collapsed.

## Stock card in the list (L1)
10. One card per stock: radius 18px, `--c1`, 3px left rail in the role colour (`--hold`, `--watch`, `--idea`), hairline border. Selected: `--sel` fill, rail `--pri`, 2px ring.
11. Header row (click opens the pane): name 15px/700, role chip, verdict chip, then price 14px/600 and day change 13px/600 pushed right, in `--gain`/`--loss`.
12. Under the header: up to 3 stories, then "+N more" (12px muted). No news: "No news about this stock today."
13. Cards sort by their top story (weight, then freshness). A "Latest" toggle sorts stories by time instead.

## Story (one compact style everywhere)
14. Row: direction dot (8px; `--gain` good, `--loss` bad, `--warn` mixed), headline clamped to 2 lines, 14px/20px/600.
15. Meta line 12px/16px `--tx2`: source, time, direction chip (Good for it / Bad for it / Mixed), separated by middle dots.
16. "Big story" tag (`--pric` pill, 11px/700) only on the first story of a card or section, and only if its weight is the top weight.
17. 8px vertical padding and a 1px `--line2` divider between stories. No summary text in the list; the summary shows in the pane.
18. India and World sections use the same row with a topic icon (28px tile in the topic colour) and a 11px uppercase label "India . Topic" above the headline. They show strongest first (or latest). Their chip shows only when the story names a stock of ours.

## Stock pane
19. Header: name 20px/700, role chip, symbol and exchange 12px muted, price 24px/700 and change on the right. Second line: verdict chip and one-sentence call, ellipsised.
20. Order: chart, key numbers (3-column grid), then a two-column block: Our view, Results, News about this stock, Promoters, Company filings. The block is one column under 700px.
21. Chart: ranges 1M, 6M, 1Y, 5Y (default 1Y), 260px tall on desktop and 240px otherwise, hover read-out, forecast cone to the right of the last price when a view exists.
22. Type scale: body 14px/20px; paragraph under the chart 14px muted; Our view lead sentence 16px/24px/600, the rest 14px; section titles 15px/600. No body text above 16px.
23. Numbers grid: three columns: Valuation; Profitability and Growth; Trading and Ownership (one column under 700px). Rows are 26px high: label, a range bar (mark against the usual range, shaded), right-aligned tabular value. At most 8 rows per block. Hover shows the plain-words meaning in a line under the grid.
24. Rows with no data are never shown as blank. One muted italic line per block: "Not in our data yet: ...".
25. Pane news keeps the fuller row: headline, meta line, then one "why it matters for this stock" line clamped to 2 lines. Up to 6 stories, then "+N more stories today".
26. Our view when there is none: "No view yet" box with the reason, then the chart, numbers and news still show.

## States
27. Empty list, no stock chosen: first stock is selected on desktop; on mobile nothing opens.
28. Archive tab: stories older than 2 trading days, grouped by day (newest first) with search; same story row.
29. Samples are tagged with a small "sample" pill in the prototype. In the app, show real data or hide the part; never ship the pill.
30. Selecting a headline inside a stock card keeps that card highlighted; selecting a headline in India/World clears the card highlight.
31. Arrow keys move through stocks; Esc closes the mobile pane.

## Data each part needs
Status: yes = in the current payload; pulled-not-shown = collected but the app does not show it; not collected = no source yet; sample = invented in the prototype.

- Index levels and change (Nifty 50, Bank, IT, Smallcap 100, VIX): yes.
- Index trend line (30 days): not collected in the payload (sample walk).
- Breadth (advances, declines): yes.
- FII and DII net flows: yes. Previous-day flows: yes.
- Best and worst sector: yes (sector table).
- 52-week highs and lows count: not collected (sample).
- Gainers and losers lists: yes. Heat map by sector: yes.
- Story: id, title, source, time, region, kind, weight, fade, link, sector: yes.
- Story direction and "why" per stock: yes.
- Topic label and icon: derived in the app from sector and kind (yes).
- Stock price, previous close, exchange, name: yes. Role (holding, watching, idea): yes (watchlist and holdings).
- Price history for the chart: yes (as long as the history exists; new stocks have a few days).
- Verdict and one-sentence call: yes in the call payload, but empty when the index history is missing.
- Chance of rising, likely range, reasons for and against, what would change our view: pulled-not-shown (call payload has chance, low, high, sentences; reasons lists are sample).
- Forecast cone (low, mid, high at 3 months): yes when a call exists.
- Results, last 4 quarters (sales, profit, growth): not collected (sample).
- P/E, industry P/E, EPS: not collected (sample).
- P/B, book value, dividend yield, margins, debt to equity, beta: pulled-not-shown (collected, not in the stock payload).
- ROCE, sales and profit growth over 3 and 5 years, face value: not collected.
- 52-week range, volume vs 20-day average, delivery %: yes (delivery % in head; others derived from prices).
- Market value: not collected (sample).
- Promoter holding and change; insiders; pledged; fund holding: not collected (promoter and insider figures are sample).
- Company filings (headline, kind, date): yes (events payload); filing sample rows are sample.
