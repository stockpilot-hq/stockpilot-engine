---
status: accepted
---
# The LLM reads and writes; code forecasts

**Context.** `docs/research/llm-vs-quant.md` finds factor rank is the best default at 1 and 3 months, an LLM alone does not forecast at these horizons, and the one paper supporting an LLM-adjusted rank was withdrawn. LLM backtests are contaminated by look-ahead.

**Decision.**
- Rank and range come from code.
- The LLM extracts structured facts from filings and news (attention list, caution note, a feature for the shadow model) and writes the call in English and Bengali.
- The LLM may adjust rank only after it shows incremental accuracy over 2 non-overlapping quarters on the scorecard (v3.4).
- Funds are ranked by code.
- Haiku everywhere for now.

**Consequences.** The call text can never contradict the code's rank without being flagged. LLM output is logged so it can be scored. Narrows the "analyst moves the starting chance" idea in the glossary until the v3.4 test passes.
