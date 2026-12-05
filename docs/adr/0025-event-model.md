---
status: accepted
---
# Event: one model for everything public that can move a stock

**Context.** "News" means every public happening: results, a CEO leaving, an investment, an investigation, an exchange announcement. v4.1 adds dense and historical sources, an event taxonomy, ranking, and the question of which events moved a stock. Streaming (for example Kafka) may come later.

**Decision.** News and announcements merge into one append-only `events` table. Columns:
- the ISINs concerned;
- `published_at` and `known_from`;
- `type`, empty until v4.1's taxonomy;
- `sources[]`;
- title, URL, and a pointer to the full text.

Each source is an adapter (ADR 0024), polled today. Because the table behaves as a log, a streaming adapter fits later without a migration.
