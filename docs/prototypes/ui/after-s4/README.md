# After S4: local screenshots (brief D1)

Today, Holdings, Watchlist, Market and news and the Stock pane at 1440 and 400 px on the local stack
(`pnpm shots:local`, large seed of invented stocks), top of page. Compare with `../baseline/` (Holdings is `portfolio-*`
there). The baseline uses a small hand-made dataset, so row counts differ; the structure matches. No layout changed.

- Stock pane: the chart shows the forecast range and the two level labels (the seed now carries both horizons, as the
  nightly parts do). The "What changed" section is still behind its default banner (issue #181).
- Holdings at 400 px: the date and "Open in Kite" sit on one short line under the name; rows are about 88 px (193 px after S2).
- Market and news: the Nifty reads "no day change yet" (issue #180).
- Empty figures elsewhere (chance, gain, share, move, sector, facts) say why in words. The seed has few such cases and
  these top-of-page images do not show them; the words are covered by `web/src/panes/emptyfigures*.test.tsx`. Bengali
  versions of those words are not shown in any image here (they are longer; not yet checked at 400 px).
- Row height at 400 px (about 88 px) was measured in the browser, not read from these images.
