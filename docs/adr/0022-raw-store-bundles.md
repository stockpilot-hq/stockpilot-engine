---
status: accepted
---
# The raw store writes one bundle per leg

**Context.** The raw store (GitHub Releases, ADR 0018) uploaded one asset per fetched file, and every leg repeated release lookups and asset listings. Twenty legs exhausted GitHub's API limit (403), so backfills such as #388 could not finish. Other free stores were ruled out: R2 needs a card, Actions artifacts cap at 500 MB, and the Actions cache is not durable.

**Decision.** Each leg uploads one bundle per source-year, with an index from file name to member. A bundle is a zip named by its content, so a rerun that fetches the same files finds it already uploaded; its index goes up after it, and a bundle without an index is not read. Reads download a bundle once per run. A Job flushes its raw files to the store before its watermark advances. Clients back off on 403 and 429 and watch `X-RateLimit-Remaining`. The raw store stays behind its port, with the local-folder adapter for tests.
