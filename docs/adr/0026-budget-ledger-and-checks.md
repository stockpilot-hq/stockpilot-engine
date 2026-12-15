---
status: accepted
---
# A budget ledger, and a check for every decision

_The ledger part is superseded by ADR 0029 (the write door counts KV writes); the per-ADR checks and the 50% target stand._

**Context.** Two Cloudflare accounts ran out of their database budget. ADRs 0012 and 0014 were accepted while the code went the other way.

**Decision.**
- `config/daily-budget.json` lists the planned daily D1 reads and writes and KV reads and writes for every route, Job, overlay and on-demand action. A CI check fails when a planned total passes 50% of a free limit (D1: 5M reads and 100k writes; KV: 100k reads and 1,000 writes). One production measurement compares real use against the ledger.
- Each ADR from 0020 on ships with a CI check that fails on drift: ISIN keys, `known_from` on revisable tables, a registry entry for every Job, a schema for every section, public reads through the screen store, and the ledger.
- Checks are fast and exact, with no timing-based or flaky asserts. Each check lands in the same ticket as the code that satisfies it, so no check ever blocks unrelated work.
