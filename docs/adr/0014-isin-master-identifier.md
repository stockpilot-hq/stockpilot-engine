---
status: accepted
---
# ISIN is the master identifier

**Context.** Sources key stocks and funds differently: NSE symbol, BSE code, AMFI code, Yahoo ticker, and name spellings. Symbols change on renames; names differ per source (`docs/research/source-map.md`, "Identifier spine").

**Decision.** ISIN is the key in every model table. One master-list Job maps every alias (NSE symbol, BSE code, AMFI code, Yahoo ticker, name variants) to an ISIN, with dates. Where sources overlap, they are cross-checked and disagreements are reported by the Job, not silently resolved.

**Consequences.** A source without an ISIN joins through the master list or is dropped with a report. Name-only joins are a last resort and are flagged. Funds without a clean ISIN use the AMFI code as their key inside the master list.
