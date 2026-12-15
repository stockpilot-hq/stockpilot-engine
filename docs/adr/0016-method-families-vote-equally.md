---
status: accepted
---
# Method families vote equally

**Context.** `docs/research/signals.md` and `docs/research/algorithms.md`: most published factors are redundant or do not replicate, edge decays after publication, and a larger method count raises the bar rather than the accuracy. Learned weights overfit without a long record.

**Decision.**
- Nine families. Each score is rank-normalised within sector, equal-weighted within a family, then equal-weighted across families.
- Only evidence-graded methods count toward the rank; the rest run in a shadow rank.
- Learned weights only after 12 months of scorecard (v3.4).
- Red flags are rare, computed by code (at most 10% of the universe), and only cap a rank. A sudden move is an event, not a flag.

**Consequences.** Adding a method needs an evidence grade; promotion from shadow to counted is a recorded decision. A flag that fires on more than 10% of the universe is a bug in the flag.

**Amendment (ADR 0032).** A Factor family counts only after it passed the Replay's pass rule (`py/stockpilot/forecast/pass_rule.py`, spec #641): adding it raises the top 25's mean 3-month excess return over the TRI and that excess is positive in at least half the test years. Families are judged against each other, and the failing one with the lowest lift is dropped until every family left passes. A family that fails, or has not been tested, keeps its scores in the shadow rank. The decision is the `counts` flag in `py/stockpilot/forecast/families.py`; a re-test (`python -m stockpilot.forecast.retest`) changes it. The test years choose the set, so its numbers carry that selection. Where no family counts, there is no score and no view.
