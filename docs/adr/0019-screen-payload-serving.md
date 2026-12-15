---
status: superseded by ADR 0020
---
# Screen payloads: built by Jobs, served with an ETag; where they are cached is measured

**Context.** ADR 0013 names screen payloads as the third data layer and leaves where they live to a storage measurement. ADR 0011 keeps published data as D1 Parts, because the edge cache is documented for custom domains and the app runs on `workers.dev`. The free database allows 5,000,000 rows read and 100,000 written a day (the cold-read test in `api/src/budget.test.ts` holds each route to its share); a screen open must cost almost none of it.

**Decision.**
- A **payload** is one JSON envelope per key `{key, as_of, built_at, hash, body}` (`contract/src/screens/envelope.ts`). A Job declares the payload sections it feeds (`SECTIONS` in its module, each a `Section` whose shape is one schema in the contract's `PAYLOAD_SECTIONS`, ADR 0026); the platform's publish stage (`py/stockpilot/platform/screens.py`) rebuilds them, keeps them in the `model` release (`payload_<key>.json`) and sends the screens to the screen store as a run (ADR 0020). The app once stored each envelope as a Part (dataset `payload_<key>`, ADR 0011); #432 deleted that path.
- `GET /api/payload/:key` (`api/src/payload/routes.ts`) is the one read a screen makes: the session check, then one pointer-plus-Part statement. `ETag` is the content hash; `If-None-Match` gets a 304. Per-person data never enters a payload.
- **Cache rule (set by ticket #330).** Call the preview Worker's probe `GET /api/_probe/cache` 10 times, 2 s apart, from a GitHub runner (the `measure` workflow, since removed by #647; repository variable `PREVIEW_URL`). If requests 2 to 10 show `cf-cache-status: HIT`, the Cache API works on `workers.dev`: serve Parts through it with `Cache-Control: public, max-age=60, stale-while-revalidate=600` (set `PAYLOAD_SERVING = "cache-api"` in `api/src/payload/routes.ts`; the seam and its test exist). If they do not hit, write each payload to an R2 object `payloads/<key>.json` (binding `PAYLOADS`) and serve it with `ETag` and 304; if enabling R2 asks for a payment method, stop and ask the owner. Until the numbers are in, payloads are served from Parts with `ETag` and `Cache-Control: private, no-cache` (`PAYLOAD_SERVING = "parts"`): the budget test passes on this branch.

**Measurement: not run.** The cloud session that built this cannot reach `workers.dev`, so no line below was observed. Someone with network access runs a probe and replaces this block with the real output, then sets `PAYLOAD_SERVING` per the rule and deletes `api/src/payload/probe.ts` and its mount.

```
(10 lines of "n: cf-cache-status=... age=... total=...s" go here)
```

**Chosen branch:** none yet; interim `parts` (D1 Parts with ETag).

**Consequences.** A Market open is one session check and one payload read (0 payload reads on a cache hit or while this isolate holds the Part). A payload costs one D1 row written per change, not per run. A later screen adds its key to `PAYLOAD_KEYS`, a section schema, and the Job that feeds it.
