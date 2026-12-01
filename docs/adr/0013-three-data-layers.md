---
status: accepted
---
# Three layers: raw files, model tables, screen payloads

**Context.** ADR 0011 stores published data as Parts in D1. The research (`docs/research/source-map.md`, `docs/research/trial-libs.md`) shows most sources are static files, some latest-only, and that model work wants columnar files, not small D1 rows.

**Decision.** Data moves through three layers.
1. **Raw layer:** files kept as fetched, compressed, in GitHub releases. Latest-only feeds are kept forever; feeds that can be fetched again are kept 1 year.
2. **Model tables:** parquet, derived from the raw layer (ADR 0012 rules apply).
3. **Screen payloads:** what the app reads.

**Consequences.** Each layer is rebuilt from the one before (ADR 0017). Where screen payloads live and how they are cached is set by ADR 0019.
