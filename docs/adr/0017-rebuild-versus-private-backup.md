---
status: accepted
---
> Note (5 Dec 2026): `ops/rebuild` and `rebuild.yml` were deleted in #392. v4 rebuilds by rerunning every Job from the registry (#356).
# Rebuild what is public; back up only what is lost if gone

**Context.** ADR 0011 says computed data is rebuilt and owner data and records are kept. With the three layers (ADR 0013), the line needs to be drawn by whether the source can be fetched again, and the rebuild must be fast (`docs/research/trial-libs.md` for runner timing).

**Decision.** Everything derivable from public sources must be rebuildable within 1 hour, as a full rebuild fanned out over up to 20 GitHub Actions runners. Only irreplaceable data gets a private backup: saved latest-only feeds, the call and prediction log and scorecard, model text, and owner data.

**Consequences.** No backup of model tables or screen payloads. A latest-only feed is saved on every fetch (ADR 0013) because it cannot be recovered. The 1-hour rebuild is a standing test of the Job platform (ADR 0018).
