---
status: accepted
---
# The forecast comes from code; the model reads and explains

**Context.** ADR 0015 let the model adjust the rank once it showed incremental accuracy, and ADR 0028 kept the model's own call and chance as a second view. Two views of one stock cost a reader the one answer he wants, and the model never earned a say on the scorecard.

**Decision.** Supersedes ADR 0028 and ADR 0015's promotion gate.
- One Forecast, from code: a score for every stock over the liquidity floor, its chance from a ten-bin calibration fitted only on out-of-sample predictions, its verdict word from that chance.
- The model writes short reasons from the Forecast's facts, checked so every number appears in them. It gives no call and no chance.
- The Forecast replaced the rank and `stock_call` because its mean 63-day excess over the TRI in the Replay was not lower than the rank's on the same tape (gate in spec #641). Both old Jobs and their tables go; recorded calls stay.

**Consequences.** The verdict lines (`analysis.calls`) were set for a chance with a 1% hurdle; on this base rate the Forecast's top chance is about 50%, so they read Hold for almost every stock until re-derived.
