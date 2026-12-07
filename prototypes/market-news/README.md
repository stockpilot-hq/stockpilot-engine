# Prototype: Market & News and the stock pane (spec #510, B1 #521)

A throwaway prototype. It never merges. `round3.html` is the self-contained page from round 3. The other files are its build sources (`build.py` embeds data into `template2.html`). Data is public market data from the `model` release plus hand-written values tagged "sample". The stocks shown as "yours" are examples.

## Round 4

`round4.html` is self-contained. Its sources sit in `r4/`: `shell.html` (page skeleton), `tokens.css` (verbatim copy of `web/src/theme/tokens.css`), `style.css`, `app.js` and `data.json` (the round 3 embedded data, unchanged). `python3 build4.py` rebuilds the page. The bar at the top switches the market block (S1 to S4) and the stock numbers (K3+, K1, K2); `?m=s2&k=k1&theme=dark&open=1` opens a variant directly. `shots-r4/` holds screenshots at 1440x900 and 400x860.

final.html is the approved design (owner, 8 Dec): M-a, L1, N2. RULES.md says how to rebuild it in the web app.
