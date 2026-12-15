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

**Amendment (ADR 0033).** A Factor family counts only after it passed the Replay's past-data test on the days before the year it scores; an untested family does not count (the rank counted untested ones). Failed and untested families keep their scores in the shadow rank. Where no family has passed, there is no score and no view for that day.
