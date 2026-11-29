# After S2: local screenshots (brief D1)

The five screens at 1440 and 400 px on the local stack (`pnpm shots:local`, large seed of invented stocks), top of page.
Compare with `../baseline/` (Holdings is `portfolio-*` there). The baseline uses a small hand-made dataset, so row counts
and page heights differ; the structure matches.

Holdings: each stock row's small line now ends with its price day and an "Open in Kite" link. At 1440 no cell widens
(table 1102 px in a 1150 px card). At 400 the card scrolls sideways as it did before (table 673 px in 366 px), and rows
with the longer small line are taller (up to 193 px; they were up to 156 px).
