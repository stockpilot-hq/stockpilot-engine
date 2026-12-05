---
status: accepted
---
# Two speeds: a daily screen and fast overlays

**Context.** Prices will refresh every 15 minutes, events as they arrive, and Analyse on demand (v4.1). If one daily screen held everything, every refresh would rebuild every screen.

**Decision.**
- A **screen** holds what changes once a run: rank, calls, history, charts. It is stored at run-keyed addresses (ADR 0020).
- An **overlay** holds what changes faster: the latest price for every stock, the latest events, and per-stock Analyse results. Each overlay is one small bundle with its own pointer, cached for minutes. The client lays it over the screen, so a price and a chart's last point update in place.
- One overlay update is one store write. In v4 the morning run refreshes overlays, and Analyse writes its own. Faster schedules are a v4.1 change, not a redesign.
- An overlay is stored at `pointer:overlay:<name>` as the bundle itself, so one update is one write. The Worker serves it at `/api/pointer/overlay/<name>` with an ETag and `private, max-age=30`; an open screen looks again every minute. Names: `prices` (every stock's latest close, written after the screens of a platform run) and `analyse.<SYMBOL>` (written when the Analyse Job ends; the pane shows it when its day is not older than the stored answer).
