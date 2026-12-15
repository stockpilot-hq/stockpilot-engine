---
status: accepted
---
# Source adapters over one outbound call

**Context.** Every Job handled each outside source's quirks itself. NSE's file addresses, the 8 July 2024 cutover, the holiday 404 and the HTML-instead-of-file page were copied into the prices, master and indices Jobs, so a quirk fixed in one stayed broken in the others. ADR 0018 gave a Job its `Source` and `Policy`; ADR 0022 put the raw files behind a store. Neither said who knows a source.

**Decision.**
- **One adapter per source,** a module in `py/stockpilot/sources/`, standing on the outbound call (`Client`, `platform/client.py`). It owns the source's hosts, addresses, cutovers, weekend, holiday and "not published yet" rules, the HTML-instead-of-file check and the field parsing. A Job names no host, address or cutover date; a test scans the three NSE Jobs for them.
- **Three typed outcomes** (`sources/outcome.py`) besides rows: `Absent(reason)` (nothing for this ask, and normal), `Refused(reason)` (it would not answer after the retries) and `Changed(what)` (it answered in a shape the adapter does not know). The outbound call's `Missing` becomes `Absent`, its `Refused` exception becomes `Refused`, and a parse that finds a column gone or a file that is no longer a zip becomes `Changed`. Absent and Refused already reach the runner as named gaps; a Job that is handed `Changed` fails its run with the source's words (`rows_or_fail`).
- **Two ways in, one set of rules.** The adapter class (`NseArchives(client, now)`) answers `bhavcopy(day)`, `delivery(day)`, `indices(day)` and the master lists through a `Client`; it is the seam the tests use, with the replay transport over the recorded bundles. A Job on the platform declares its `Source`s from the adapter's `*_items(window)` and `POLICY`, and its `transform` parses the kept files with the adapter's `*_rows(body, day)`. The runner still fetches, caches in the raw layer and fans out; it learns no source.
- **Time rules live in the adapter.** A weekend, a day before a file kind existed (delivery before 23 Aug 2019) and today before 19:00 IST are `Absent` with no request; the clock is injected. A Job's items skip those days, so the run plans no request for them.
- **Source health.** Health per source is stored as rows in the existing health table, one per source per run, with a `kind` column (`job` or `source`) keyed by kind, name and run. A later ticket adds it; the adapter's outcomes are what it counts.
- **Tests.** Each adapter is tested through the outbound call with the replay transport: real rows, a holiday stub read as `Absent`, a refusal read as `Refused`, a reshaped file read as `Changed`.

**Consequences.** Extends ADR 0018 and ADR 0022. Each later adapter (BSE, the NSE JSON API, Yahoo, the news feeds, AMFI, the raw store) follows the same shape and takes its quirks out of the Jobs. The BSE adapter (`py/stockpilot/sources/bse.py`) carries the legacy and UDiFF bhavcopy, the master read and the announcements feed; BSE's holiday stub is `Absent` for every read, and a legacy row has no ISIN (its scrip code is the symbol), which the Job places through the master list.
