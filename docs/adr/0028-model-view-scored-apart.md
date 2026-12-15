---
status: superseded by ADR 0032
---
# The model writes its own dated view, scored apart from the mechanical call

**Context.** ADR 0015 lets the LLM read and write while code forecasts, and lets it adjust rank only after it shows incremental accuracy on the scorecard. v4.1 (#426) has Haiku read the stocks that need it. That needs a place for the model's read that cannot be mistaken for the rank, and a rule for when a read is due.

**Decision.** Amends ADR 0015.
- The `model_read` Job picks stocks by trigger (a mechanical verdict changed, a level crossed, a large tagged story, new results or a filing, about to enter Ideas), under a daily cap. A stock with no trigger keeps its last read.
- The model sees the mechanical numbers and the stock's news and writes its own view (call, chance, reasons, risks) with English and Bengali text, checked as Analyse's answers are. A refused answer keeps nothing.
- The view is stored in `model_views`, one row per stock and day, as a record (ADR 0024), beside the mechanical call and never in place of it.
- The view never moves rank, the calls history or Ideas membership. It is scored apart from the mechanical call; the scorecard compares the two.
- The v3.4 rule stands: the LLM may adjust rank only after it shows incremental accuracy over 2 non-overlapping quarters on that scorecard. Until then the two views sit side by side.

**Consequences.** A disagreement between the two views is visible, not resolved. Owner-data order (stocks needing action on Today, then the watchlist) is applied by the Worker's owner read, never in a public Job.
